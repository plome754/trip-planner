// 畫面與操作。
const $ = (s, el = document) => el.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const money = (n, cur = 'TWD') => (cur === 'TWD' ? 'NT$' : cur + ' ') + Number(n).toLocaleString('zh-TW', { maximumFractionDigits: ['TWD', 'JPY', 'KRW', 'VND', 'IDR'].includes(cur) ? 0 : 2 });
const opts = (pairs, sel) => pairs.map(([v, l]) => `<option value="${esc(v)}"${String(v) === String(sel) ? ' selected' : ''}>${esc(l)}</option>`).join('');

/* ---------- 狀態 ---------- */
const routes = load('tp-routes', {}), wx = load('tp-wx', {});
const ui = { tab: 'today', day: 0, tripId: null, cur: null, fold: {}, y: {}, snap: null };
// 可以收合的區塊；自己開關過就記住
const fold = (id, title, body, open) => `<details class="fold" data-fold="${id}"${(ui.fold[id] ?? open) ? ' open' : ''}><summary>${title}</summary>${body}</details>`;
document.addEventListener('click', e => { const s = e.target.closest('.fold>summary'); if (s) ui.fold[s.parentElement.dataset.fold] = !s.parentElement.open; });
try { ui.cur = sessionStorage.getItem('tp-cur'); } catch { /* 用上次的旅程 */ }
// 每個分頁各自記住正在看的旅程，不會被別的分頁切走
const trip = () => byId(db.trips, ui.cur) || byId(db.trips, db.cur) || db.trips[0];
const setCur = id => { ui.cur = db.cur = id; };
let toastTimer;
function toast(msg, undo) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button data-act="undo">復原</button>' : ''}`;
  const host = $('#sheet').open ? $('#sheet') : document.body;
  host.append(el); el.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('on'), undo ? 8000 : 3500);
}

/* ---------- 圖示 ---------- */
const ICON = {
  today: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/>',
  plan: '<circle cx="6" cy="5" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="M6 7.5v3c0 4 12 1 12 6"/>',
  book: '<path d="M3 7h18v4a1.8 1.8 0 0 0 0 3.6V18H3v-3.400a1.8 1.800 0 0 0 0-3.600z"/><path d="M14 7v11" stroke-dasharray="2 2"/>',
  prep: '<path d="M4 6.500l1.500 1.500L8 5M4 13l1.500 1.500L8 11.500M4 19.500L5.500 21 8 18M12 7h8M12 13.500h8M12 20h8"/>',
  cost: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M16 15h2"/>',
  talk: '<path d="M4 5h16v11H11l-4.500 4v-4H4z"/><path d="M8 9h8M8 12.500h5"/>',
  notes: '<path d="M5 3.500h14v17H5z"/><path d="M8.500 8h7M8.500 12h7M8.500 16h4"/>',
  about: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 7.500v.5"/>',
  more: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  sos: '<path d="M12 3l8 3v6c0 5-3.500 8-8 9.500C7.500 20 4 17 4 12V6z"/><path d="M12 8.500v6M9 11.500h6"/>',
};
const icon = n => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[n]}</svg>`;
const TABS = [['today', '今天'], ['plan', '行程'], ['book', '訂位'], ['cost', '花費'], ['prep', '準備'], ['talk', '句子'], ['notes', '筆記'], ['sos', '緊急']];

/* ---------- 天氣取得 ---------- */
const transport = p => p.out && hasLoc(p.out);
function spotOnMap(t, p) {   // 飛機、火車有兩個點，取離目的地近的
  if (!transport(p)) return p;
  if (!hasLoc(p)) return p.out;
  return hasLoc(t) && kmBetween(p.out, t) < kmBetween(p, t) ? p.out : p;
}
function dayPlace(t, date) {
  const h = hotelTonight(t, date) || hotelBefore(t, date);
  if (h && h.loc && hasLoc(h.loc)) return h.loc;
  const s = stopsOf(t, diffDays(t.start, date)).find(p => hasLoc(p) && !transport(p));
  return s || (hasLoc(t) ? t : null);
}
const wxBusy = new Set(), wxFail = {};
function weatherOn(t, date) {
  const p = dayPlace(t, date);
  if (!p) return null;
  const key = `${p.lat.toFixed(1)},${p.lon.toFixed(1)},${t.start},${t.end}`, hit = wx[key];
  if ((!hit || Date.now() - hit.at > 3 * 36e5) && !wxBusy.has(key) && !(wxFail[key] > Date.now() - 6e4)) {
    wxBusy.add(key);
    fetchWeather(p.lat, p.lon, t.start, t.end, nowIn(t.tz).date)
      .then(days => {
        wx[key] = { at: Date.now(), days };
        Object.keys(wx).slice(0, -20).forEach(k => delete wx[k]);
        store('tp-wx', wx);
      })
      .catch(() => { wxFail[key] = Date.now(); })
      .finally(() => { wxBusy.delete(key); softRender(); });
  }
  if (hit && hit.days[date]) return hit.days[date];
  return wxBusy.has(key) ? { loading: true } : wxFail[key] ? { failed: true } : null;
}
function wxLine(t, date) {
  const w = weatherOn(t, date);
  if (!w) return '這天還沒有天氣資料';
  if (w.loading) return '天氣讀取中…';
  if (w.failed) return '天氣讀取失敗，稍後會再試';
  return `${w.kind === 'lastyear' ? '去年同期 ' : ''}${wxText(w.code)} ${w.min} 到 ${w.max}°C${w.rain !== null ? `，降雨 ${w.rain}%` : ''}`;
}
function wxSummary(t) {
  const all = [];
  for (let d = 0; d < dayCount(t); d++) { const w = weatherOn(t, addDays(t.start, d)); if (w && w.max !== undefined) all.push(w); }
  if (!all.length) return null;
  return { min: Math.min(...all.map(w => w.min)), max: Math.max(...all.map(w => w.max)), rain: all.some(w => w.rain >= 40 || (w.rain === null && w.code >= 51 && (w.code < 71 || w.code > 77))), snow: all.some(w => (w.code >= 71 && w.code <= 77) || w.code === 85 || w.code === 86), days: all.length };
}

/* ---------- 匯率 ---------- */
let rateFail = false, rateBusy = false;
function ensureRates() {
  if (rateBusy || rateFail || (db.rates && Date.now() - db.rates.fetched < 12 * 36e5)) return;
  rateBusy = true;
  fetchRates().then(r => { quiet(() => { db.rates = r; }); }).catch(() => { rateFail = true; setTimeout(() => { rateFail = false; }, 6e5); }).finally(() => { rateBusy = false; softRender(); });
}
const twdPer = cur => cur === 'TWD' ? 1 : db.manual[cur] || (db.rates && db.rates.rates[cur] ? 1 / db.rates.rates[cur] : null);
const rateText = r => r >= 1 ? r.toFixed(2) : r.toPrecision(3);

/* ---------- 畫面框架 ---------- */
let dragging = false, pendingRender = false;
const typing = a => !!a && !!a.closest('#view') && /INPUT|SELECT|TEXTAREA/.test(a.tagName) && a.type !== 'checkbox';
let pressing = false;
function softRender() {   // 背景資料回來時更新；正在輸入、按著按鈕或拖拉就等一下
  if (dragging || pressing || typing(document.activeElement)) { pendingRender = true; return; }
  pendingRender = false; render();
}
const flushRender = () => { if (pendingRender) softRender(); };
document.addEventListener('focusout', () => setTimeout(flushRender, 0));
document.addEventListener('pointerdown', () => { pressing = true; }, true);
for (const ev of ['pointerup', 'pointercancel']) document.addEventListener(ev, () => setTimeout(() => { pressing = false; flushRender(); }, 60), true);
// 重畫後把焦點放回同一個按鈕
function focusPath(a) {
  if (!a || !a.closest('#view,#nav,#top') || typing(a)) return '';
  const f = a.closest('form[data-form]');
  if (f) return `form[data-form="${f.dataset.form}"] ${a.name ? `[name="${a.name}"]${a.type === 'checkbox' ? `[value="${CSS.escape(a.value)}"]` : ''}` : 'button'}`;
  const d = ['act', 'change', 'id', 'tab', 'day'].filter(k => a.dataset[k] !== undefined).map(k => `[data-${k}="${CSS.escape(a.dataset[k])}"]`).join('');
  return d && a.closest('#view,#nav,#top').id ? `#${a.closest('#view,#nav,#top').id} ${d}` : '';
}

function render() {
  syncNav();
  captureDrafts();
  const t = trip(), focus = focusPath(document.activeElement);
  $('#view').dataset.trip = t ? t.id : '';
  if (t) { ui.cur = t.id; try { sessionStorage.setItem('tp-cur', t.id); } catch { /* 不影響使用 */ } }
  const top = clash ? clashHtml() : '';
  document.body.classList.toggle('empty', !t);
  if (!t) {
    $('#top').innerHTML = ''; $('#nav').innerHTML = '';
    $('#view').innerHTML = `${top}<section class="welcome"><h1>把整趟旅程<br>排成一條路線</h1>
      <p>填目的地和日期，加入想去的地方，就能排好每天的順序、交通時間和該出門的時刻。</p>
      <button class="btn main" data-act="newTrip">建立旅程</button>
      <button class="btn" data-act="sample">先看東京範例</button>
      <button class="link" data-act="importTrip">匯入備份檔</button><button class="link" data-act="about">關於這個 App</button>${tipHtml()}</section>`;
    return;
  }
  if (ui.tripId !== t.id) {
    ui.tripId = t.id;
    const d = diffDays(t.start, nowOn(t).date);
    ui.day = d >= 0 && d < dayCount(t) ? d : 0;
  }
  ui.day = Math.min(ui.day, dayCount(t) - 1);
  $('#top').innerHTML = `<button class="trip" data-act="trips" aria-label="切換或管理旅程"><strong>${esc(t.name)}</strong><span>${dateLabel(t.start)} – ${dateLabel(t.end)}</span></button>
    <button class="btn small" data-act="editTrip">旅程設定</button>`;
  $('#nav').innerHTML = TABS.map(([k, l]) => `<button data-act="tab" data-tab="${k}"${ui.tab === k ? ' aria-current="page"' : ''}>${icon(k)}<span>${l}</span></button>`).join('') + `<button class="more" data-act="more"${['prep', 'talk', 'notes'].includes(ui.tab) ? ' aria-current="page"' : ''}>${icon('more')}<span>更多</span></button><button class="about" data-act="about">${icon('about')}<span>關於</span></button>`;
  { const d = dayOnScreen(t); if (d >= 0 && d < dayCount(t)) planTransit(t, d); }   // 先套用查過的班次
  $('#view').className = 'v-' + ui.tab;
  $('#view').innerHTML = top + (navigator.onLine ? '' : '<p class="notice offline">目前離線。天氣和匯率是上次更新的資料，搜尋暫時不能用。</p>') + (ui.tab === 'today' ? tipHtml(t) : '') + VIEWS[ui.tab](t);
  restoreDrafts();
  if (focus && document.activeElement === document.body) { const el = $(focus); if (el) el.focus({ preventScroll: true }); }
  hydratePhotos();
  if (ui.tab === 'plan') drawMap(t);
  if (ui.tab === 'plan' || ui.tab === 'today') {
    const day = ui.tab === 'plan' ? ui.day : diffDays(t.start, nowOn(t).date);
    if (day >= 0 && day < dayCount(t)) fetchRoutes(schedule(t, day, routes, null, ui.tab === 'today' ? liveOf(t, nowOn(t)) : null).legs, routes, () => { store('tp-routes', routes); softRender(); });
    runTransit();
  }
}

/* ---------- 今天頁的回報 ---------- */
const liveOf = (t, now) => ({ rec: (t.live || {})[now.date] || {}, now: now.min });
const DAYS7 = [1, 2, 3, 4, 5, 6, 0], dayName = d => '週' + '日一二三四五六'[d];
const closedText = p => `每${(p.closed || []).slice().sort((a, b) => DAYS7.indexOf(a) - DAYS7.indexOf(b)).map(dayName).join('、')}公休`;
function liveCard(s, live, now, i, here, next) {   // i：目前這一站的順序；here 沒有值代表正在前往 next
  const btn = (k, id, label, extra = '') => `<button class="btn small" data-act="live" data-k="${k}" data-id="${id}"${extra}>${label}</button>`;
  const late = (k, id) => btn(k, id, '晚了 15 分', ' data-n="15"') + btn(k, id, '晚了 30 分', ' data-n="30"');
  const r = here || next;
  if (!r) return '';
  const id = r.stop.id, did = live.rec[id] || {}, riding = here && here.arr && (now.left === here.stop.bookingId || now.min >= here.begin);
  const landed = !here || !here.arr || (here.arr.off <= 0 && now.min >= here.arr.min + here.arr.off * 1440 && (now.left === here.stop.bookingId || !now.home));
  const title = !here ? `前往 ${esc(r.stop.name)}` : riding ? `搭乘 ${esc(r.stop.name)}` : did.in != null ? `你在 ${esc(r.stop.name)}，${hhmm(did.in)} 到` : `現在應該在 ${esc(r.stop.name)}`;
  const shift = here ? did.lateOut : did.lateIn;
  return `<section class="live"><h2>${title}</h2><div class="row">${!here || (did.in == null && !riding) ? btn('in', id, '我到了') : ''}${here && landed ? btn('out', id, '我要離開了', ` data-arrive="${r.arrive}"`) : ''}${late(here ? 'lateOut' : 'lateIn', id)}</div>
    ${shift ? `<p class="hint">已順延 ${dur(shift)}</p>` : ''}${here && did.in != null && next && landed ? `<button class="link" data-act="live" data-k="in" data-id="${next.stop.id}" data-prev="${id}" data-leg="${next.leg ? next.leg.min : 0}">我已經到 ${esc(next.stop.name)} 了</button>` : ''}</section>`;
}
function lateWarn(t, day, live, i) {
  const x = suggestSkip(t, day, routes, live, i);
  if (!x) return '';
  const p = x.row.stop, miss = x.row.arrive - toMin(p.fixed);
  return `<div class="alert"><b>${miss > 0 ? `趕不上 ${esc(p.name)}（${p.fixed}），會晚到 ${dur(miss)}` : `${esc(p.name)}（${p.fixed}）會比該到的時間晚 ${dur(x.row.late)}`}</b>
    <p>${x.skip ? `建議跳過${wantOf(x.skip) === 'must' ? '（這是必去，請自己斟酌）' : ''} ${esc(x.skip.name)}，${x.still > 0 ? `跳過後仍會晚 ${dur(x.still)}` : '就能準時到'}。` : '跳過前面的地點也來不及，請考慮改搭較快的交通工具，或聯絡對方改時間。'}</p>
    ${x.skip ? `<div class="row"><button class="btn small" data-act="live" data-k="skip" data-id="${x.skip.id}">今天跳過 ${esc(x.skip.name)}</button></div>` : ''}</div>`;
}

/* ---------- 出發前的時間 ---------- */
const inTaiwan = p => hasLoc(p) && p.lat > 21.5 && p.lat < 25.7 && p.lon > 118 && p.lon < 122.4;
const firstRide = t => t.bookings.filter(b => isRide(b) && b.date && b.time).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))[0];
// 去程還沒從台灣起飛前，「現在」用台灣時間；之後用目的地時間
function nowOn(t) {
  const b = firstRide(t), tw = nowIn('Asia/Taipei');
  if (b && (inTaiwan(b.loc) || (b.type === 'flight' && !hasLoc(b.loc) && b.date <= t.start))) {
    if (tw.date + tw.time < b.date + b.time) return { ...tw, home: true };
    return { ...nowIn(t.tz), left: b.id };
  }
  return nowIn(t.tz);
}
const earlyText = (e, when) => `${when} ${hhmm(e.at)} 就要到${e.b.loc && e.b.loc.name ? esc(e.b.loc.name) : callPlace(e.b)}，搭 ${dateLabel(e.b.date)} ${e.b.time} 的 ${esc(e.b.title)}。`;
const earlyAlert = (e, plan) => `<p class="alert">${earlyText(e, plan === true ? '這天' : e.at >= 1080 ? '今晚' : '今天')}${e.leg ? `建議 ${hhmm(e.leave)} 前出發。` : ''}${e.tight ? `<b>${plan === true ? '這天' : '今天'}的行程排得太晚，會趕不上。</b>` : ''}</p>`;

const VIEWS = {
  /* ===== 今天 ===== */
  today(t) {
    ensureRates();
    const now = nowOn(t), local = nowIn(t.tz), tw = nowIn('Asia/Taipei'), n = dayCount(t), day = diffDays(t.start, now.date);
    const clocks = `<div class="clocks"><div><span>當地時間</span><b>${local.time}</b><small>${dateLabel(local.date)}</small></div><div><span>台灣時間</span><b>${tw.time}</b><small>${dateLabel(tw.date)}</small></div></div>`;
    const openTodos = t.todos.filter(x => !x.done).sort((a, b) => (a.due || '9').localeCompare(b.due || '9'));
    const todoList = openTodos.length ? `<section><h2>接下來要辦的事</h2><ul class="checks">${openTodos.slice(0, 5).map(x => todoItem(x, tw.date)).join('')}</ul></section>` : '';
    if (day < 0) {
      const bad = t.people.filter(p => ['bad', 'none'].includes(passportState(t, p.passport).level));
      // 凌晨的班次：前一天晚上就要到，旅程開始前也要提醒
      const calls = [];
      for (let k = day; k < 0; k++) earlyRides(t, addDays(t.start, k), routes, null).filter(e => e.b.id !== now.left).forEach(e => calls.push(k === day ? earlyAlert(e) : `<p class="notice">${earlyText(e, dateLabel(addDays(t.start, k)))}</p>`));
      const fly = now.left && need(t.bookings, now.left), land = fly && arrivalOf(fly, t);
      return `${calls.join('')}<div class="hero">${fly ? `<p>已經出發</p><h1>搭乘中 ${esc(fly.title)}${land ? `，${dateLabel(land.date)} ${fly.endTime} 抵達` : ''}</h1></div>${clocks}` : `<p>距離出發</p><p class="huge">${-day}<small> 天</small></p><p>${esc(t.city || COUNTRIES[t.country].name)}，共 ${n} 天</p></div>${clocks}`}
        ${bad.length ? `<p class="alert">護照要處理：${bad.map(p => `${esc(p.name)}（${passportState(t, p.passport).text}）`).join('、')} <button class="link" data-act="tab" data-tab="prep">查看</button></p>` : ''}
        ${todoList}${weatherStrip(t)}`;
    }
    if (day >= n) {
      const spent = t.expenses.reduce((a, e) => a + e.twd, 0);
      return `<div class="hero"><p>旅程結束了</p><p class="huge">${n}<small> 天</small></p><p>去了 ${t.places.filter(p => p.day !== null).length} 個地方，花了 ${money(spent)}</p></div>${clocks}<button class="btn" data-act="exportTrip" data-photos="1">匯出這趟旅程</button>`;
    }
    const live = liveOf(t, now), plan = schedule(t, day, routes), s = schedule(t, day, routes, null, live), told = s.rows.reduce((a, r, i) => (live.rec[r.stop.id] || {}).in != null ? i : a, -1), off = now.left ? s.rows.findIndex(r => r.stop.bookingId === now.left) : -1,   // 已經起飛的去程
      by = told >= 0 && told >= off, out = by && live.rec[s.rows[told].stop.id].out != null,   // 有回報就以回報為準
      here = by ? (out ? undefined : s.rows[told]) : s.rows.find((r, i) => i === off ? now.min < r.depart : i > off && r.arrive <= now.min && now.min < r.depart), next = by ? s.rows[told + 1] : s.rows.find((r, i) => i > off && r.arrive > now.min), pos = by ? told : here ? s.rows.indexOf(here) : next ? s.rows.indexOf(next) - 1 : s.rows.length - 1;
    let hero;
    if (next) {
      const left = next.leave - now.min, idx = s.rows.indexOf(next), spot = hasLoc(next.stop);
      hero = `<div class="hero"><p>${here ? `現在：${esc(here.stop.name)}` : `第 ${day + 1} 天`}</p><h1>下一站 ${esc(next.stop.name)}</h1>
        ${out && next.leg ? `<p class="huge">${hhmm(next.arrive)}<small> 預計抵達</small></p><p>${MODES[next.leg.mode]}約 ${dur(next.leg.min)}</p>` : next.leg ? `<p class="huge">${hhmm(next.leave)}<small> 出門</small></p><p>${left > 0 ? `還有 ${dur(left)}` : left === 0 ? '現在該出門了' : `已經晚了 ${dur(-left)}`}，${MODES[next.leg.mode]}約 ${dur(next.leg.min)}，${hhmm(next.arrive)} 到</p>`
        : `<p class="huge">${hhmm(next.arrive)}<small> 抵達</small></p><p>${idx === 0 ? '今天的第一站' : '沒有位置資料，無法估算路程'}</p>`}
        ${next.meals.filter(m => m + MEAL_MIN > now.min).map(m => `<p>${mealText(m)}</p>`).join('')}
        ${next.stop.fixed ? `<p>預約時間 ${next.stop.fixed}</p>` : ''}
        ${spot ? `<a class="btn main" target="_blank" rel="noopener" href="${esc(gmap(next.stop, next.leg ? next.leg.mode : 'transit'))}">開始導航</a>` : ''}</div>`;
    } else if (plan.rows.length) {
      hero = `<div class="hero"><p>第 ${day + 1} 天</p><h1>${here && here.arr && now.min < here.begin ? `準備搭乘 ${esc(here.stop.name)}，${here.stop.fixed} 出發` : here && here.arr && now.min >= here.arr.off * 1440 + here.arr.min ? `已抵達 ${esc(here.stop.name)}，${hhmm(here.depart)} 前預留入境時間` : here && here.arr ? `搭乘中 ${esc(here.stop.name)}，${offTime(here.arr.off, here.arr.min, here.arr.date)} 抵達` : here ? `最後一站 ${esc(here.stop.name)}` : '今天的行程走完了'}</h1>${s.back ? `<a class="btn main" target="_blank" rel="noopener" href="${esc(gmap(s.back.hotel.loc, s.back.leg.mode))}">導航回住宿</a>` : ''}</div>`;
    } else hero = `<div class="hero"><p>第 ${day + 1} 天</p><h1>今天還沒排行程</h1><button class="btn main" data-act="goDay" data-day="${day}">去排行程</button></div>`;
    const skipped = stopsOf(t, day).filter(p => (live.rec[p.id] || {}).skip);
    const books = t.bookings.filter(b => b.date === now.date || (b.type === 'hotel' && b.endDate === now.date) || (arrivalOf(b, t) || {}).date === now.date || s.early.some(e => e.b === b)), h = hotelTonight(t, now.date);
    return s.early.filter(e => e.b.id !== now.left).map(e => earlyAlert(e)).join('') + lateWarn(t, day, live, pos) + hero + liveCard(s, live, now, pos, here, next) + clocks + `<p class="wxline">今天天氣：${esc(wxLine(t, now.date))}</p>
      ${h ? `<button class="btn wide" data-act="driver" data-id="${h.id}">給司機看今晚住宿地址</button>` : ''}
      ${books.length ? `<section><h2>今天用到的訂位</h2>${books.map(b => bookingCard(b)).join('')}</section>` : ''}
      ${plan.rows.length ? `<section><h2>今天的行程</h2>${timeline(t, s, day, true, now.min, off, { plan, past: by ? i => i < told || (i === told && out) : null })}${skipped.length ? `<ul class="wish">${skipped.map(p => `<li><span class="grow"><b>${esc(p.name)}</b><span>今天跳過</span></span><button class="btn small" data-act="live" data-k="unskip" data-id="${p.id}">恢復</button></li>`).join('')}</ul>` : ''}${Object.keys(live.rec).length ? '<button class="link" data-act="liveReset">清除今天的回報，回到原本的計畫</button>' : ''}</section>` : ''}${todoList}`;
  },

  /* ===== 行程 ===== */
  plan(t) {
    const n = dayCount(t), s = schedule(t, ui.day, routes), rank = Object.keys(WANTS), wish = wishOf(t).sort((a, b) => rank.indexOf(wantOf(a)) - rank.indexOf(wantOf(b))), lock = isLocked(t, ui.day), note = COUNTRIES[t.country].navNote;
    const tabs = Array.from({ length: n }, (_, d) => `<button data-act="day" data-day="${d}"${d === ui.day && !ui.all ? ' aria-current="true"' : ''} style="--line:${LINE_COLORS[d % 7]}"><b>第 ${d + 1} 天</b><span>${dateLabel(addDays(t.start, d))}${isLocked(t, d) ? ' 鎖定' : ''}</span></button>`).join('');
    const warn = [];
    s.rows.filter(r => closedOn(r.stop, s.date)).forEach(r => warn.push(`${r.stop.name}這天公休（${closedText(r.stop)}），請換一天。`));
    s.rows.filter(r => r.late > 0).forEach(r => warn.push(`${r.stop.name}會遲到 ${dur(r.late)}，請提早出門、縮短前面的停留或自動排順序。`));
    if (s.end > 22 * 60 && !s.night) warn.push(`行程到 ${hhmm(s.end)} 才結束，可以把部分地點移到別天。`);
    if (s.missed.length) warn.push(`${s.missed.join('和')}時段排滿了，沒有留到用餐時間。`);
    s.rows.forEach(r => { if (r.leg && r.leg.mode === 'walk' && r.leg.min > 40) warn.push(`到${r.stop.name}要走 ${dur(r.leg.min)}，建議改搭車。`); });
    const night = s.rows.findIndex(r => r.arr && r.arr.off > 0);
    if (night >= 0 && night < s.rows.length - 1) warn.push(`${s.rows[night].stop.name}要到${offTime(s.rows[night].arr.off, s.rows[night].arr.min, s.rows[night].arr.date)}才抵達，後面的地點請移到抵達那天。`);
    const bar = `<div class="days" role="group" aria-label="選擇日期"><button data-act="allDays"${ui.all ? ' aria-current="true"' : ''} style="--line:#5B6B78"><b>全部</b><span>${n} 天地圖</span></button>${tabs}</div>`;
    const region = t.places.filter(p => !p.bookingId && hasLoc(p)).length > 1;
    const bigBtn = `<button class="mapbig" data-act="mapBig">${ui.bigMap ? '縮小' : '放大'}</button>`, big = (ui.bigMap ? ' big' : '') + (!ui.all && pickedLeg(s) ? ' picked1' : '');
    if (ui.all) return `${bar}<div class="planbody${big}"><div class="mapwrap"><div id="mapslot"></div>${bigBtn}<p class="hint">圓圈裡的數字是第幾天，灰色小圓點是想去清單。點一下就能移到別天。</p></div>
      <div class="planlist"><ul class="overview">${Array.from({ length: n }, (_, d) => { const list = stopsOf(t, d); return `<li style="--line:${LINE_COLORS[d % 7]}"><button data-act="day" data-day="${d}"><b>第 ${d + 1} 天 <small>${dateLabel(addDays(t.start, d))}${isLocked(t, d) ? '，鎖定' : ''}</small></b><span>${list.length ? list.map(p => esc(p.name)).join('、') : '還沒有地點'}</span></button></li>`; }).join('')}</ul>
      ${wish.length ? `<p class="hint">想去清單還有 ${wish.length} 個地點沒排。</p>` : ''}<div class="row">${region ? '<button class="btn" data-act="region">依區域重排</button>' : ''}<button class="btn" data-act="gImport">從 Google 匯入</button><button class="btn" data-act="gTrip">在 Google 地圖打開</button></div></div></div>`;
    return `${bar}
    <div class="planbody${big}" style="--line:${LINE_COLORS[ui.day % 7]}">
      <div class="mapwrap"><div id="mapslot"></div>${bigBtn}<p class="hint tapmap">在地圖上長按（電腦按右鍵）可加入那個位置</p></div>
      <div class="planlist">
        <div class="daybar"><label>出門 <input type="time" value="${s.startAt === undefined ? '09:00' : hhmm(s.startAt)}" data-change="dayStart" aria-label="出門時間"></label><span class="wxline">${esc(wxLine(t, s.date))}</span></div>
        ${lock ? '<p class="notice">這天已鎖定，自動排程不會動到。<button class="link" data-act="lockDay">解除鎖定</button></p>' : ''}
        ${s.rows.length ? `<p class="sum">${s.rows.length} 站，交通 ${dur(s.travel)}，${hhmm(s.end)} 結束</p>` : ''}
        ${s.early.map(e => earlyAlert(e, true)).join('')}
        ${warn.length > 2 ? fold('warn', `<span class="late">有 ${warn.length} 個地方要注意</span>`, warn.map(w => `<p class="alert">${esc(w)}</p>`).join(''), false) : warn.map(w => `<p class="alert">${esc(w)}</p>`).join('')}
        ${note ? `<p class="hint">${esc(note)}</p>` : ''}
        ${s.checkout ? `<p class="notice">今天退房：${esc(s.checkout.title)}${s.checkout.endTime ? `，${s.checkout.endTime} 前` : ''}</p>` : ''}
        ${s.landed && !s.rows.length ? `<p class="notice">${hhmm(s.landed.min)} 抵達${s.landed.loc ? ' ' + esc(s.landed.loc.name) : ''}（${esc(s.landed.b.title)}）</p>` : ''}
        ${s.rows.length ? timeline(t, s, ui.day) : '<p class="blank">這天還沒有地點。加入幾個想去的地方，再按「自動排順序」。</p>'}
        <div class="acts3"><button class="btn main" data-act="addPlace" data-day="${ui.day}">加入地點</button>${s.rows.length > 1 && !lock ? '<button class="btn" data-act="sortDay">自動排順序</button>' : ''}<button class="btn" data-act="dayMenu">更多</button></div>
        ${fold('wish', `想去清單 <small>${wish.length}</small>`, `${wish.length ? `<ul class="wish">${wish.map(p => `<li><button class="grow" data-act="editPlace" data-id="${p.id}"><b>${esc(p.name)}</b><span>${[wantOf(p) === 'want' ? '' : WANTS[wantOf(p)], `停留 ${dur(p.stay)}`, (p.closed || []).length ? closedText(p) : '', SLOTS[p.slot] ? `適合${SLOTS[p.slot][0]}` : '', hasLoc(p) ? '' : '待定位'].filter(Boolean).join('，')}</span></button><button class="btn small" data-act="toDay" data-id="${p.id}" aria-label="把${esc(p.name)}排入第 ${ui.day + 1} 天">排入</button><button class="btn small" data-act="move" data-id="${p.id}" aria-label="把${esc(p.name)}移到某一天">別天</button></li>`).join('')}</ul>` : '<p class="blank">還沒決定哪天去的地方，先收藏在這裡。</p>'}
          <div class="row">${wish.length ? '<button class="btn" data-act="planAll">自動分配到每天</button>' : ''}<button class="btn" data-act="addPlace" data-day="">收藏地點</button><button class="btn" data-act="gImport">從 Google 匯入</button>${waiting(t).length ? `<button class="btn" data-act="fixLoc">補上 ${waiting(t).length} 個位置</button>` : ''}</div>`, !s.rows.length)}
        <p class="hint">時間來源：<a href="https://transitous.org/sources/" target="_blank" rel="noopener">Transitous</a>（大眾運輸）、<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>（道路，不含路況）。標「約」的是估算，出發前請再確認。</p>
      </div></div>`;
  },

  /* ===== 訂位 ===== */
  book(t) {
    const guess = t.bookings.filter(b => (arrivalOf(b, t) || {}).guess);
    const list = t.bookings.slice().sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
    return `<div class="head"><h1>訂位資料</h1><button class="btn main" data-act="addBooking">新增訂位</button></div>
      <p class="hint">存好日期和時間後，會自動排進當天行程。</p>
      ${guess.length ? `<div class="notice"><b>請確認抵達日期</b><p>下面的班次沒有填抵達日期，目前是依時間推測的。請對照機票或車票。</p>${guess.map(b => { const a = arrivalOf(b, t); return `<div class="ask"><span>${esc(b.title)}：${dateLabel(b.date)} ${b.time} 出發，<b>${dateLabel(a.date)} ${b.endTime} 抵達</b></span><div class="row"><button class="btn small" data-act="arriveOk" data-id="${b.id}" data-date="${a.date}">沒錯</button><button class="btn small" data-act="editBooking" data-id="${b.id}">修改</button></div></div>`; }).join('')}</div>` : ''}
      ${list.length ? list.map(b => bookingCard(b, true)).join('') : '<p class="blank">還沒有訂位。先加入機票和住宿，每天的路線就會從住宿出發計算。</p>'}`;
  },

  /* ===== 準備 ===== */
  prep(t) {
    const today = nowIn('Asia/Taipei').date, sum = wxSummary(t), done = t.packing.filter(p => p.done).length;
    const cats = [...new Set(t.packing.map(p => p.cat))];
    return `<h1>出發前準備</h1>
      <section><h2>護照</h2>${t.people.length ? `<ul class="people">${t.people.map(p => { const st = passportState(t, p.passport); return `<li><label><b>${esc(p.name)}</b><span class="st ${st.level}">${st.text}</span><input type="date" value="${esc(p.passport)}" data-change="passport" data-id="${p.id}" aria-label="${esc(p.name)}的護照到期日"></label></li>`; }).join('')}</ul>` : '<p class="blank">在「旅程設定」加入同行的人，就能檢查護照效期。</p>'}
        <p class="hint">各國效期規定不同，請以 <a href="https://www.boca.gov.tw/" target="_blank" rel="noopener">外交部領事事務局</a> 公告為準。</p></section>
      <section><h2>待辦事項</h2><ul class="checks">${t.todos.slice().sort((a, b) => a.done - b.done || (a.due || '9').localeCompare(b.due || '9')).map(x => todoItem(x, today, true)).join('')}</ul>
        <form class="inline" data-form="todo"><input name="text" required placeholder="新增待辦" aria-label="新增待辦"><input name="due" type="date" aria-label="期限"><button class="btn">加入</button></form></section>
      <section><h2>行李 <small>${done}／${t.packing.length}</small></h2>
        <p class="hint">${sum ? `旅程期間約 ${sum.min} 到 ${sum.max}°C${sum.rain ? '，可能下雨' : ''}${sum.snow ? '，可能下雪' : ''}。` : '還沒有天氣資料，先依天數建議。'}</p>
        <button class="btn wide" data-act="packSuggest">依天數和天氣補上建議行李</button>
        ${cats.map(c => fold('pack-' + esc(c), `${esc(c)} <small>${t.packing.filter(p => p.cat === c && p.done).length}／${t.packing.filter(p => p.cat === c).length}</small>`, `<ul class="checks">${t.packing.filter(p => p.cat === c).map(p => `<li><label><input type="checkbox" data-change="pack" data-id="${p.id}"${p.done ? ' checked' : ''}><span>${esc(p.text)}</span></label><button class="x" data-act="delPack" data-id="${p.id}" aria-label="刪除${esc(p.text)}">×</button></li>`).join('')}</ul>`, false)).join('')}
        <form class="inline" data-form="pack"><input name="text" required placeholder="新增行李" aria-label="新增行李"><button class="btn">加入</button></form></section>`;
  },

  /* ===== 花費 ===== */
  cost(t) {
    ensureRates();
    const spent = t.expenses.reduce((a, e) => a + e.twd, 0), left = t.budget - spent, r = twdPer(t.cur), today = nowIn(t.tz).date;
    const by = EXPENSE_CATS.map(c => [c, t.expenses.filter(e => e.cat === c).reduce((a, e) => a + e.twd, 0)]).filter(x => x[1]).sort((a, b) => b[1] - a[1]), top = by.length ? by[0][1] : 1;
    const curs = [...new Set([t.cur, 'TWD', ...Object.keys(CUR_NAMES)])].map(c => [c, `${CUR_NAMES[c] || c} ${c}`]);
    const days = [...new Set(t.expenses.map(e => e.date))].sort().reverse();
    return `<h1>花費</h1>
      <div class="budget"><div><span>${t.budget ? (left >= 0 ? '剩餘預算' : '超出預算') : '已花費'}</span><b class="${t.budget && left < 0 ? 'over' : ''}">${money(t.budget ? Math.abs(left) : spent)}</b></div>
        <p>${t.budget ? `已花 ${money(spent)}，總預算 ${money(t.budget)}` : '還沒設定總預算'} <button class="link" data-act="editTrip">設定預算</button></p>
        ${t.budget ? `<div class="meter"><i class="${left < 0 ? 'over' : ''}" style="width:${Math.min(100, spent / t.budget * 100)}%"></i></div>` : ''}</div>
      <section><h2>記一筆</h2><form class="expense" data-form="expense">
        ${expenseFields(t)}<button class="btn main full">記下這筆</button></form></section>
      ${t.cur !== 'TWD' ? fold('fx', '換算台幣', `${r ? `<div class="conv"><label>${esc(CUR_NAMES[t.cur] || t.cur)}<input id="fx1" type="number" inputmode="decimal" value="${r < 0.01 ? 100000 : r < 1 ? 1000 : 100}" data-input="fx1"></label><span>＝</span><label>台幣<input id="fx2" type="number" inputmode="decimal" value="${Math.round((r < 0.01 ? 100000 : r < 1 ? 1000 : 100) * r)}" data-input="fx2"></label></div>
        <p class="hint">1 ${t.cur}＝${rateText(r)} 台幣，${db.manual[t.cur] ? '這是你自訂的匯率。' : `${new Date(db.rates.at).toLocaleDateString('zh-TW')} 更新，非銀行現鈔價。`}</p>` : `<p class="alert">${rateFail ? '匯率讀取失敗，請自己輸入匯率。' : '匯率讀取中…'}</p>`}
        <form class="inline" data-form="rate"><input name="rate" type="number" step="any" min="0" placeholder="自訂：1 ${t.cur} 等於多少台幣" aria-label="自訂匯率"><button class="btn">套用</button></form>
        <p class="hint">留白套用就會改回網路匯率（<a href="https://www.exchangerate-api.com" target="_blank" rel="noopener">Rates By Exchange Rate API</a>）。已記的帳會保留當時匯率。</p>`, false) : ''}
      ${by.length ? `<section><h2>分類統計</h2><ul class="bars">${by.map(([c, v]) => `<li><span>${c}</span><i><b style="width:${v / top * 100}%"></b></i><em>${money(v)}</em></li>`).join('')}</ul></section>` : ''}
      ${splitSection(t)}
      <section><h2>明細</h2>${days.length ? days.map(d => `<h3>${dateLabel(d)} <small>${money(t.expenses.filter(e => e.date === d).reduce((a, e) => a + e.twd, 0))}</small></h3><ul class="ledger">${t.expenses.filter(e => e.date === d).map(e => `<li><button class="grow" data-act="editExpense" data-id="${e.id}"><b>${esc(e.note || e.cat)}</b><span>${[e.note ? e.cat : '', t.people.length > 1 && e.payer ? esc(personName(t, e.payer)) + '付，' + (e.split || []).length + ' 人分' : ''].filter(Boolean).join('，')}</span></button><div class="amt"><b>${money(e.amount, e.cur)}</b>${e.cur !== 'TWD' ? `<span>${money(e.twd)}</span>` : ''}</div><button class="x" data-act="delExpense" data-id="${e.id}" aria-label="刪除這筆花費">×</button></li>`).join('')}</ul>`).join('') : '<p class="blank">還沒有花費紀錄。</p>'}</section>`;
  },

  /* ===== 緊急 ===== */
  sos(t) {
    const c = COUNTRIES[t.country], tel = n => `tel:${n.replace(/[^+\d]/g, '')}`, s = t.safety;
    const call = (label, n, note) => `<a class="call" href="${tel(n)}"><span>${esc(label)}${note ? `<small>${esc(note)}</small>` : ''}</span><b>${esc(n)}</b></a>`;
    const hotels = t.bookings.filter(b => b.type === 'hotel');
    return `<h1>緊急資訊</h1>
      ${c.police ? `<div class="big2"><a href="${tel(c.police)}"><span>${c.name}報警</span><b>${c.police}</b></a><a href="${tel(c.ambulance)}"><span>救護車</span><b>${c.ambulance}</b></a></div>` : '<p class="alert">這個國家沒有內建電話，出發前請先查好當地報警與救護車號碼，記在下方緊急聯絡人。</p>'}
      <section><h2>台灣駐外單位</h2>
        ${c.office ? c.sos.map(n => call(c.office, n, '急難救助專線')).join('') + (c.main ? call(c.office, c.main, '總機，一般事務') : '') : '<p class="blank">沒有內建駐外館處電話，請查外交部領事事務局網站。</p>'}
        ${call('外交部緊急聯絡中心', '+886-800-085-095', '從國外撥打需付費')}
        <p class="hint">駐外電話於 2026 年 12 月 25 日查自 <a href="https://www.boca.gov.tw/" target="_blank" rel="noopener">外交部領事事務局</a>，出發前請再確認。急難救助專線只供車禍、搶劫、生命安全等緊急情況使用。</p></section>
      <section><h2>給司機看的住宿地址</h2>${hotels.length ? hotels.map(h => `<button class="btn wide" data-act="driver" data-id="${h.id}">${esc(h.title)}</button>`).join('') : '<p class="blank">在「訂位」加入住宿後，這裡可以放大顯示當地語言地址。</p>'}</section>
      <section><h2>緊急聯絡人</h2>${s.contacts.map(p => `<div class="line">${call(p.name, p.phone)}<button class="x" data-act="delContact" data-id="${p.id}" aria-label="刪除${esc(p.name)}">×</button></div>`).join('')}
        <form class="inline" data-form="contact"><input name="name" required placeholder="姓名與關係" aria-label="姓名與關係"><input name="phone" type="tel" required placeholder="電話，含國碼" aria-label="電話"><button class="btn">加入</button></form></section>
      ${fold('med', '醫療與保險', `<form data-form="safety" class="stack">
        <label>血型<input name="blood" value="${esc(s.blood)}"></label><label>過敏<textarea name="allergy" rows="2">${esc(s.allergy)}</textarea></label>
        <label>用藥與病史<textarea name="meds" rows="2">${esc(s.meds)}</textarea></label><label>保險公司、保單號碼與電話<textarea name="insurance" rows="2">${esc(s.insurance)}</textarea></label>
        <button class="btn main">儲存</button></form><p class="hint">這些資料只存在這台裝置的瀏覽器裡，沒有加密。匯出的備份檔也會包含。</p>`, false)}`;
  },
};

/* ---------- 共用片段 ---------- */
function todoItem(x, today, full) {
  const late = !x.done && x.due && x.due < today;
  return `<li><label><input type="checkbox" data-change="todo" data-id="${x.id}"${x.done ? ' checked' : ''}><span>${esc(x.text)}${x.due ? `<small class="${late ? 'late' : ''}">${dateLabel(x.due)}${late ? ' 已過期' : ''}</small>` : ''}</span></label>${full ? `<button class="x" data-act="delTodo" data-id="${x.id}" aria-label="刪除${esc(x.text)}">×</button>` : ''}</li>`;
}
function weatherStrip(t) {
  const cells = [];
  for (let d = 0; d < Math.min(dayCount(t), 14); d++) {
    const date = addDays(t.start, d), w = weatherOn(t, date);
    cells.push(`<li><b>${dateLabel(date)}</b><span>${w && w.max !== undefined ? wxText(w.code) : w && w.loading ? '讀取中' : w && w.failed ? '讀取失敗' : '無資料'}</span><span>${w && w.max !== undefined ? `${w.min} 到 ${w.max}°` : ''}</span><small>${w && w.kind === 'lastyear' ? '去年同期' : w && w.rain != null ? `雨 ${w.rain}%` : ''}</small></li>`);
  }
  return `<section><h2>旅程天氣</h2><ul class="wx">${cells.join('')}</ul><p class="hint">天氣資料：<a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a></p></section>`;
}
function bookingCard(b, edit) {
  const arr = arrivalOf(b, trip());
  const time = b.type === 'hotel' ? `${b.date ? dateLabel(b.date) : ''} 入住${b.time ? ' ' + b.time : ''}，${b.endDate ? dateLabel(b.endDate) : ''} 退房${b.endTime ? ' ' + b.endTime : ''}` : `${b.date ? dateLabel(b.date) : ''} ${b.time}${arr ? ` 出發，${arr.off ? dateLabel(arr.date) + ' ' : ''}${b.endTime} 抵達${arr.guess ? '（抵達日期待確認）' : ''}` : b.endTime ? '–' + b.endTime : ''}`;
  return `<article class="ticket"><div class="tt"><span>${BOOKING_TYPES[b.type].name}</span><h3>${esc(b.title)}</h3><p>${esc(time)}</p>${b.loc ? `<p class="addr">${esc(b.loc.address || b.loc.name)}${b.loc2 ? ` → ${esc(b.loc2.name || b.loc2.address)}` : ''}</p>` : ''}${b.note ? `<p>${esc(b.note)}</p>` : ''}
    <div class="row">${b.type === 'hotel' ? `<button class="btn small" data-act="driver" data-id="${b.id}">給司機看</button>` : ''}${b.loc && hasLoc(b.loc) ? `<a class="btn small" target="_blank" rel="noopener" href="${esc(gmap(b.loc, 'transit'))}">導航</a>` : ''}${outLink(b.url, '訂位網站')}${edit ? `<button class="btn small" data-act="editBooking" data-id="${b.id}">編輯</button>` : ''}</div></div>
    ${b.code ? `<button class="code" data-act="copy" data-text="${esc(b.code)}" aria-label="複製訂位代號 ${esc(b.code)}"><small>訂位代號</small><b>${esc(b.code)}</b></button>` : ''}</article>`;
}
const mealText = m => `${hhmm(m)}–${hhmm(m + MEAL_MIN)} 用餐時間`, mealLines = (list, cls) => list.map(m => `<div class="meal ${cls}"><span>${mealText(m)}</span></div>`).join('');
function timeline(t, s, day, readonly, nowMin, off = -1, o = {}) {
  const was = o.plan && Object.fromEntries(o.plan.rows.map(r => [r.stop.id, r.arrive]));
  const color = LINE_COLORS[day % 7];
  const legRow = (leg, stop, to, from) => {
    const info = !leg || leg.known ? '' : trShort(leg.tr, addDays(t.start, day));
    if (!leg) return '';
    const id = stop ? stop.id : 'back', on = !readonly && ui.leg && ui.leg.day === day && ui.leg.id === id, full = on && !leg.known ? trText(leg.tr, addDays(t.start, day)) : '';
    const what = `<b>${info ? '' : MODES[leg.mode] + ' '}${leg.known || info ? '' : '約 '}${dur(leg.min)}</b> <span>${info || (leg.known ? '你填的時間' : `${leg.km.toFixed(1)} 公里`)}</span>`;
    const act = stop && `data-act="compare" data-id="${stop.id}" data-lat="${leg.from.lat}" data-lon="${leg.from.lon}"`;
    return `<div class="leg ${leg.mode}${on ? ' on' : ''}">${!readonly ? `<button class="how" data-act="legMap" data-id="${id}" aria-expanded="${!!on}" aria-label="在地圖上看${stop ? `到${esc(stop.name)}` : '回住宿'}怎麼走">${what}</button>` : stop ? `<button class="how" data-act="compare" data-id="${stop.id}" data-lat="${leg.from.lat}" data-lon="${leg.from.lon}" aria-label="換到${esc(stop.name)}的交通方式">${what}</button>` : `<span class="how">${what}</span>`}<a target="_blank" rel="noopener" href="${esc(gmap(to, leg.mode, from))}">導航</a>${on ? `<div class="legmore">${full ? `<p>${full}</p>` : ''}${stop ? `<button class="btn small" ${act}>換交通工具</button>` : ''}<button class="btn small" data-act="legOff">看整天</button></div>` : ''}</div>`;
  };
  const firstHotel = !s.landed && s.first && s.first.loc && hasLoc(s.first.loc);
  return `<div class="tl${readonly ? ' ro' : ''}" style="--line:${color}">
    ${s.landed && s.rows.length ? `<div class="end"><time>${hhmm(s.landed.min)}</time><i></i><span>抵達 ${esc(s.landed.loc ? s.landed.loc.name || s.landed.b.title : s.landed.b.title)}，${s.landed.b.type === 'flight' ? '入境後 ' : ''}${hhmm(s.startAt)} 開始行程${s.landed.guess ? '（抵達日期待確認）' : ''}</span></div>` : ''}
    ${s.rows.length ? mealLines(s.rows[0].meals, 'pre') : ''}${firstHotel && s.rows.length ? `<div class="end"><time>${hhmm(s.rows[0].leave)}</time><i></i><span>從 ${esc(s.first.title)} 出發</span></div>` : ''}
    <ol id="${readonly ? '' : 'stops'}">${s.rows.map((r, i) => {
      const p = r.stop, b = p.bookingId && t.bookings.find(x => x.id === p.bookingId);
      const past = o.past ? o.past(i) : nowMin !== undefined && (i < off || (i !== off || !r.arr || r.arr.off <= 0) && r.depart <= nowMin && (off < 0 || i <= off || r.arrive <= nowMin));
      return `<li data-id="${p.id}" class="${past ? 'past' : ''}">${i ? mealLines(r.meals, '') : ''}${legRow(r.leg, p, p, r.leg && r.leg.from)}${i && !r.leg ? '<div class="leg none">缺少位置，沒有計入交通時間</div>' : ''}
        ${r.gap >= 30 ? `<div class="gap">這裡前面有 ${dur(r.gap)} 空檔</div>` : ''}
        <div class="stop"><time>${hhmm(r.arrive)}</time><i>${i + 1}</i><button class="body" data-act="${b ? 'editBooking' : 'editPlace'}" data-id="${b ? b.id : p.id}">
          <b>${esc(p.name)}</b><span>${b && b.type === 'hotel' ? (b.time ? `${b.time} 起可入住` : '辦理入住') : b && ['flight', 'train'].includes(b.type) ? `${r.arr ? offTime(r.arr.off, r.arr.min, r.arr.date) : hhmm(r.begin + p.stay)} 抵達${r.arr && r.arr.guess ? '（日期待確認）' : ''}${p.after ? `，預留 ${dur(p.after)}入境` : ''}` : `停留 ${dur(p.stay)}${r.inside.length ? '，加上用餐' : ''}，${hhmm(r.depart)} 離開`}</span>
          ${p.fixed ? `<span class="fix">${p.fixed} ${b && ['flight', 'train'].includes(b.type) ? '出發' : '預約'}${p.lead ? `，提早 ${dur(p.lead)}到` : ''}</span>` : ''}
          ${r.need !== null && r.need < 0 ? `<span class="fix">${hhmm(r.need)} 到${b ? callPlace(b) : '現場'}</span>` : ''}
          ${was && Math.abs(was[p.id] - r.arrive) >= 1 ? `<span>原定 ${hhmm(was[p.id])}</span>` : ''}${wantOf(p) !== 'want' ? `<span>${WANTS[p.want]}</span>` : ''}
          ${closedOn(p, s.date) ? `<span class="late">${dateLabel(s.date)}公休</span>` : ''}${slotGap(p, r.begin) ? `<span class="late">適合${SLOTS[p.slot][0]}去</span>` : ''}
          ${r.late ? `<span class="late">會遲到 ${dur(r.late)}</span>` : ''}${ticketOf(t, p) ? `<span>${ticketLabel(t, p)}</span>` : ''}${p.note ? `<span class="memo">${esc(p.note)}</span>` : ''}</button>
          <div class="tools">${readonly ? '' : `<button class="grip" data-id="${p.id}" aria-label="拖拉調整${esc(p.name)}的順序，也可用上下方向鍵"><svg viewBox="0 0 12 18" aria-hidden="true"><path d="M2 3h8M2 9h8M2 15h8"/></svg></button>`}</div></div>${mealLines(r.inside, 'in')}</li>`;
    }).join('')}</ol>
    ${mealLines(s.tailMeals, s.back ? '' : 'after')}${s.back ? `${legRow(s.back.leg, null, s.back.hotel.loc, s.back.leg.from)}<div class="end"><time>${hhmm(s.back.arrive)}</time><i></i><span>回到 ${esc(s.back.hotel.title)}</span></div>` : ''}${mealLines(s.afterMeals, 'after')}</div>`;
}

/* ---------- 地圖 ---------- */
let map, layer, mapSig;
const mapEl = document.createElement('div');
mapEl.id = 'map';
function drawMap(t) {
  const slot = $('#mapslot');
  if (!window.L) { slot.innerHTML = '<p class="blank">地圖載入失敗，請檢查網路後重新整理。行程和時間仍可使用。</p>'; return; }
  slot.append(mapEl);
  if (!map) {
    map = L.map(mapEl, { zoomControl: true });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, crossOrigin: true, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> 貢獻者' }).addTo(map);
    layer = L.layerGroup().addTo(map);
    map.setView([23.7, 121], 6);
    map.on('contextmenu', e => placeSheet({ day: ui.all ? null : ui.day, lat: e.latlng.lat, lon: e.latlng.lng, address: '地圖上選的位置' }));
  }
  map.invalidateSize();
  layer.clearLayers();
  if (ui.all) return drawAll(t);
  const s = schedule(t, ui.day, routes), color = LINE_COLORS[ui.day % 7], pts = [];
  const sel = pickedLeg(s);
  s.legs.forEach(l => {
    if (l.km > 150 || sel) return;
    const line = l.line || [[l.from.lat, l.from.lon], [l.to.lat, l.to.lon]];
    L.polyline(line, { color: '#fff', weight: 8, opacity: .85 }).addTo(layer);
    L.polyline(line, { color, weight: 4, dashArray: l.line ? null : '2 9' }).addTo(layer);
  });
  const pin = (p, html, cls, name, act) => {
    L.marker([p.lat, p.lon], { title: name, icon: L.divIcon({ className: 'pin ' + cls, html: `<b style="--line:${color}">${html}</b>`, iconSize: [30, 30] }) }).addTo(layer).on('click', act);
  };
  const ends = p => !sel || [sel.from, sel.to].some(x => kmBetween(x, p) < .03);   // 只看一段時，只留兩端的圖釘
  if (!sel) wishOf(t).filter(hasLoc).forEach(p => pin(p, '', 'wishpin', p.name, () => run(() => placeSheet(need(trip().places, p.id)))));
  if (s.landed && s.landed.loc) { pin(s.landed.loc, '抵', 'hotelpin', s.landed.b.title, () => run(() => bookingSheet(need(trip().bookings, s.landed.b.id)))); pts.push([s.landed.loc.lat, s.landed.loc.lon]); }
  const hotel = (s.back && s.back.hotel) || s.first;
  if (hotel && hotel.loc && hasLoc(hotel.loc) && ends(hotel.loc)) { pin(hotel.loc, '宿', 'hotelpin', hotel.title, () => run(() => bookingSheet(need(trip().bookings, hotel.id)))); pts.push([hotel.loc.lat, hotel.loc.lon]); }
  s.rows.forEach((r, i) => {
    const p = spotOnMap(t, r.stop);
    if (!hasLoc(p) || !ends(p)) return;
    pts.push([p.lat, p.lon]);
    pin(p, i + 1, '', r.stop.name, () => run(() => r.stop.bookingId ? bookingSheet(need(trip().bookings, r.stop.bookingId)) : placeSheet(need(trip().places, r.stop.id))));
  });
  if (sel) { fitMap(t, drawLeg(t, sel, color), ui.day + 'leg' + ui.leg.id); return legLabels(sel); }
  fitMap(t, pts, ui.day);
}
function fitMap(t, pts, key) {
  const sig = t.id + key + JSON.stringify(pts) + mapEl.clientWidth + 'x' + mapEl.clientHeight;
  if (sig !== mapSig) {
    mapSig = sig;
    if (pts.length > 1) map.fitBounds(pts, { padding: !String(key).includes('leg') ? [34, 34] : mapEl.clientWidth < 600 ? [62, 58] : [170, 70], maxZoom: 16, animate: false });
    else if (pts.length) map.setView(pts[0], 14, { animate: false });
    else if (hasLoc(t)) map.setView([t.lat, t.lon], 11, { animate: false });
  }
}

function drawAll(t) {   // 全部天數：每天一種顏色
  const pts = [], far = [], dot = (p, html, cls, color, name, act) => L.marker([p.lat, p.lon], { title: name, icon: L.divIcon({ className: 'pin ' + cls, html: `<b style="--line:${color}">${html}</b>`, iconSize: [30, 30] }) }).addTo(layer).on('click', () => run(act));
  wishOf(t).filter(hasLoc).forEach(p => { pts.push([p.lat, p.lon]); dot(p, '', 'wishpin', '#7A8791', p.name, () => moveSheet(need(trip().places, p.id))); });
  for (let d = 0; d < dayCount(t); d++) {
    const color = LINE_COLORS[d % 7];
    let prev = null;
    stopsOf(t, d).forEach(x => {
      const p = spotOnMap(t, x);
      if (!hasLoc(p)) return;
      const at = [p.lat, p.lon];
      if (prev && kmBetween({ lat: prev[0], lon: prev[1] }, p) < 150) { L.polyline([prev, at], { color: '#fff', weight: 6, opacity: .8 }).addTo(layer); L.polyline([prev, at], { color, weight: 3 }).addTo(layer); }
      prev = at; (x.out ? far : pts).push(at);
      dot(p, d + 1, x.bookingId ? 'hotelpin' : '', color, `第 ${d + 1} 天 ${x.name}`, () => x.bookingId ? bookingSheet(need(trip().bookings, x.bookingId)) : moveSheet(need(trip().places, x.id)));
    });
  }
  fitMap(t, pts.length ? pts : far, 'all');
}

/* ---------- 移到某一天、依區域重排 ---------- */
const todayIndex = t => diffDays(t.start, nowOn(t).date);
const kmText = km => km < 1 ? `${Math.max(1, Math.round(km * 10)) * 100} 公尺` : `${km.toFixed(1)} 公里`;
function moveSheet(p) {
  const t = trip(), list = moveChoices(t, p, todayIndex(t));
  sheet(`把「${p.name}」移到…`, `<ul class="triplist move">${list.map(x => {
    const info = [x.stops.length ? `${x.stops.length} 站` : '還沒有地點', x.km !== null ? `最近的景點 ${kmText(x.km)}` : ''].filter(Boolean).join('，');
    const bad = [x.closed ? '這天公休' : '', x.locked ? '已鎖定' : '', x.past ? '已經過了' : '', !x.fits && x.d !== p.day ? `會排太晚${mealsOn(t, x.d) ? '、沒時間吃飯' : ''}或讓預約遲到` : ''].filter(Boolean).join('、');
    return `<li><button type="button" data-act="moveTo" data-id="${p.id}" data-day="${x.d}" style="--line:${LINE_COLORS[x.d % 7]}"${x.d === p.day ? ' disabled' : ''}><b>第 ${x.d + 1} 天 ${dateLabel(addDays(t.start, x.d))}${x.d === p.day ? '（目前在這天）' : ''}${x.best ? ' <em>最順路</em>' : ''}</b><span>${info}</span>${bad ? `<span class="late">${bad}</span>` : ''}</button></li>`;
  }).join('')}${p.day !== null ? `<li><button type="button" data-act="moveTo" data-id="${p.id}" data-day="" style="--line:var(--rule)"><b>想去清單</b><span>先不決定哪一天</span></button></li>` : ''}</ul>${p.fixed ? `<p class="hint">這個地點有固定時間 ${p.fixed}，移過去後時間不變。</p>` : ''}`, '', `<button type="button" class="btn" data-act="editPlace" data-id="${p.id}">編輯地點</button>`);
}
const planSig = t => JSON.stringify([t.id, t.places, t.bookings, t.locked, t.start, t.end, t.dayStart, t.meals, t.noMeals, t.lat, t.lon]);
function regionSheet() {
  const t = trip(), from = Math.max(0, todayIndex(t) + 1), r = from < dayCount(t) ? regionPlan(t, from) : null;   // 今天和過去的天不動
  if (!r) return toast(from >= dayCount(t) ? '沒有剩下的日子可以重排' : '能排的日子都鎖定了，請先解除鎖定');
  const same = !r.moved.length, better = r.after.split < r.before.split || r.added || r.after.km < r.before.km - .1;
  if (same || !better) return toast('目前的安排已經很集中，不需要重排');
  ui.region = { sig: planSig(t), days: r.free.map(d => [d, stopsOf(r.t, d).map(p => p.id)]) };
  const from1 = p => r.old[p.id] === p.day ? '' : r.old[p.id] === null ? '從想去清單' : `原本第 ${r.old[p.id] + 1} 天`;
  sheet('依區域重新排：預覽', `<p>還沒有改動你的行程。看過沒問題再按「套用」。</p>
    <ul class="sumlist"><li>相近卻拆在不同天的景點：<b>${r.before.split} 組 → ${r.after.split} 組</b></li>${r.added ? `<li>從想去清單排入 <b>${r.added} 個</b></li>` : `<li>估計總路程：<b>${r.before.km.toFixed(1)} → ${r.after.km.toFixed(1)} 公里</b></li>`}</ul>
    ${r.out.length ? `<div class="alert"><b>${r.out.length} 個地點排不進去，會留在想去清單</b><ul class="steps">${r.out.map(x => `<li>${esc(x.name)}${x.was !== null ? `（原本第 ${x.was + 1} 天）` : ''}：${esc(x.why)}</li>`).join('')}</ul></div>` : ''}
    ${Array.from({ length: dayCount(t) }, (_, d) => { const list = stopsOf(r.t, d); return `<div class="pday" style="--line:${LINE_COLORS[d % 7]}"><b>第 ${d + 1} 天 <small>${dateLabel(addDays(t.start, d))}${isLocked(t, d) ? '，鎖定不動' : d < from ? '，不動' : ''}</small></b>${list.length ? `<ol>${list.map(p => `<li>${esc(p.name)}${p.fixed ? ` <small>${p.fixed}</small>` : ''}${from1(p) ? ` <em>${from1(p)}</em>` : ''}</li>`).join('')}</ol>` : '<p class="mute">沒有地點</p>'}</div>`; }).join('')}`,
    '', '<button type="button" class="btn" data-act="close">取消</button><button type="button" class="btn main" data-act="applyRegion">套用</button>');
}

/* ---------- 彈出表單 ---------- */
let picked = {}, results = {};
function sheet(title, body, form, extra = '') {
  $('#toast').classList.remove('on'); document.body.append($('#toast'));
  const d = $('#sheet');
  ui.edit = null; ui.sheetTrip = form && form !== 'trip' ? trip().id : null;
  d.innerHTML = `<form ${form ? `data-form="${form}"` : 'data-form="none"'}><header><h2>${esc(title)}</h2><button type="button" class="x" data-act="close" aria-label="關閉">×</button></header><div class="sbody">${body}</div>${form || extra ? `<footer>${extra}${form ? '<button class="btn main">儲存</button>' : ''}</footer>` : ''}</form>`;
  if (clash) $('.sbody', d).insertAdjacentHTML('afterbegin', clashHtml());
  if (!d.open) d.showModal();
  ui.snap = null; queueMicrotask(() => { ui.snap = formSnap(); });   // 等這次的欄位都填好再記
  syncNav();
}
const closeSheet = () => { closeAsk(); ui.snap = null; document.body.append($('#toast')); $('#sheet').close(); syncNav(); };

/* ---------- 沒儲存的內容：關閉前先問 ---------- */
// 打開視窗時記下表單內容，關閉時比對；改了又改回來不算有改
function formSnap() {
  const f = $('#sheet form');
  if (!$('#sheet').open || !f || f.dataset.form === 'none') return null;
  return JSON.stringify([[...f.elements].filter(e => e.name && e.type !== 'file').map(e => e.type === 'checkbox' ? e.checked : e.value),
    [...f.querySelectorAll('.loc')].map(b => { const p = picked[b.dataset.loc]; return p && [p.lat, p.lon]; }), f.dataset.form === 'note' ? [notePhotos.map(p => p.id), shrinking] : 0]);
}
const sheetDirty = () => ui.snap !== null && formSnap() !== ui.snap;
let askThen = null;
function askLeave(then) {
  const d = $('#ask'); askThen = then;
  if (d.open) return;
  d.innerHTML = '<h2>內容還沒儲存</h2><p>要繼續編輯，還是放棄剛才的修改？</p><div class="row"><button type="button" class="btn danger" data-act="askDrop">放棄</button><button type="button" class="btn main" data-act="askStay" autofocus>繼續編輯</button></div>';
  d.showModal();
}
function closeAsk() { askThen = null; if ($('#ask').open) $('#ask').close(); }
const leaveSheet = () => sheetDirty() ? askLeave(closeSheet) : closeSheet();
const LEAVES = ['close', 'move', 'ticket', 'fixNext'];   // 視窗裡會離開表單的按鈕

/* ---------- 返回鍵 ---------- */
// 每個分頁、每個打開的視窗各佔一筆瀏覽紀錄。畫面先變，紀錄再跟著對齊
let navQueued = false, navBack = 0;
function syncNav() { if (!navQueued) { navQueued = true; queueMicrotask(() => { navQueued = false; alignNav(); }); } }
function alignNav() {
  if (navBack) return;   // 正在退回上一筆，等它完成
  const open = $('#sheet').open, here = { tp: 1, tab: ui.tab };
  if (!history.state || !history.state.tp) history.replaceState(here, '');
  const s = history.state;
  if (!s.sheet) {
    if (s.tab !== ui.tab) history.pushState(here, '');
    if (open) history.pushState({ ...here, sheet: true }, '');
  } else if (s.tab !== ui.tab) history.replaceState(open ? { ...here, sheet: true } : here, '');
  else if (!open) { navBack = setTimeout(() => { navBack = 0; }, 1000); history.back(); }
}
function showTab(tab, y = 0) { ui.y[ui.tab] = scrollY; ui.tab = tab; render(); scrollTo(0, y); }
addEventListener('popstate', e => {
  if (navBack) { clearTimeout(navBack); navBack = 0; return alignNav(); }
  const s = e.state && e.state.tp ? e.state : null;
  if ($('#ask').open) { closeAsk(); return alignNav(); }   // 再按一次返回＝繼續編輯
  if ($('#sheet').open) {
    if (sheetDirty()) { askLeave(closeSheet); return alignNav(); }
    closeSheet();
  }
  if (s && s.tab !== ui.tab && VIEWS[s.tab]) showTab(s.tab, ui.y[s.tab]);
  syncNav();
});
history.scrollRestoration = 'manual';
addEventListener('pagehide', () => { history.scrollRestoration = 'auto'; });
addEventListener('pageshow', () => { history.scrollRestoration = 'manual'; });
addEventListener('beforeunload', e => { if (sheetDirty()) { e.preventDefault(); e.returnValue = ''; } });
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || e.isComposing || !($('#ask').open || $('#sheet').open)) return;
  e.preventDefault();
  if (!e.repeat) { if ($('#ask').open) closeAsk(); else leaveSheet(); }
});
// 有些瀏覽器會自己關掉視窗（例如 Android 的返回手勢），一樣先問
for (const [id, leave] of [['#sheet', () => leaveSheet()], ['#ask', () => closeAsk()]]) $(id).addEventListener('cancel', e => { if (e.target === e.currentTarget) { e.preventDefault(); leave(); } });
$('#sheet').addEventListener('close', () => {
  if ($('#sheet').open) return;
  if (ui.snap === null) return syncNav();
  $('#sheet').showModal(); leaveSheet();
});
function locField(key, label, val, hint = '輸入店名、景點或地址') {
  picked[key] = val && hasLoc(val) ? { name: val.name, address: val.address, lat: val.lat, lon: val.lon } : null;
  return `<div class="loc" data-loc="${key}"><label>${label}<span class="sr">搜尋</span><span class="searchrow"><input type="search" data-search="${key}" placeholder="${hint}"><button type="button" class="btn" data-act="search" data-key="${key}">搜尋</button></span></label><div class="picked">${pickedText(key)}</div><ul class="results"></ul></div>`;
}
const pickedText = key => picked[key] ? `<span>已選：${esc(picked[key].name || picked[key].address || '自訂位置')}</span><button type="button" class="link" data-act="clearLoc" data-key="${key}">清除</button>` : '<span class="mute">還沒選位置</span>';

function tripSheet(t) {
  ui.editing = t ? t.id : null;
  const x = t || { name: '', country: 'JP', start: addDays(nowIn('Asia/Taipei').date, 30), end: addDays(nowIn('Asia/Taipei').date, 34), people: [{ id: uid(), name: '我', passport: '' }], budget: '', meals: true };
  sheet(t ? '旅程設定' : '建立旅程', `
    <label>旅程名稱<input name="name" required value="${esc(x.name)}" placeholder="例如：東京五日"></label>
    <label>國家<select name="country">${opts(Object.entries(COUNTRIES).map(([k, c]) => [k, c.name]), x.country)}</select></label>
    ${locField('city', '主要城市', t && hasLoc(t) ? { name: t.city, address: t.city, lat: t.lat, lon: t.lon } : null, '例如：東京')}
    <div class="two"><label>出發日<input type="date" name="start" required value="${x.start}"></label><label>回國日<input type="date" name="end" required value="${x.end}"></label></div>
    <label>同行的人<input name="people" value="${esc(x.people.map(p => p.name).join('、'))}" placeholder="用頓號分開，例如：我、小美"></label>
    <label>總預算（台幣）<input name="budget" type="number" inputmode="numeric" min="0" value="${x.budget || ''}"></label>
    <label class="check"><input type="checkbox" name="meals"${x.meals ? ' checked' : ''}><span>自動留用餐時間<small>11:30–13:30 和 17:30–19:30 各留 60 分鐘。單獨某一天不要留，可以在那天的「更多」關掉。</small></span></label>
    <p class="error" role="alert"></p>`, 'trip', t ? '<button type="button" class="btn danger" data-act="delTrip">刪除旅程</button>' : '');
  beginEdit(t && { id: t.id, ...tripView(t) }, readTrip);
}
const tripView = t => ({ name: t.name, country: t.country, city: hasLoc(t) ? { name: t.city, lat: t.lat, lon: t.lon } : null, start: t.start, end: t.end, budget: t.budget, meals: !!t.meals, names: t.people.map(p => p.name) });
function readTrip(f) {
  const v = Object.fromEntries(new FormData(f)), c = picked.city;
  return { name: v.name.trim(), country: v.country, city: c ? { name: c.name, lat: c.lat, lon: c.lon } : null, start: v.start, end: v.end, budget: Number(v.budget) || 0, meals: !!v.meals, names: [...new Set(v.people.split(/[、,，]/).map(s => s.trim()).filter(Boolean))] };
}
let placeSheet = function (p) {
  const t = trip(), saved = p.id;
  ui.editing = saved || null; ui.pmode = p.mode;
  sheet(saved ? '編輯地點' : p.day === null ? '收藏想去的地方' : '加入地點', `
    ${locField('place', '找地點', p, '店名、景點、地址或 Google 地圖網址')}
    <label>名稱<input name="name" required value="${esc(p.name)}"></label>
    <div class="two"><label>哪一天<select name="day">${opts([['', '想去清單'], ...Array.from({ length: dayCount(t) }, (_, d) => [d, `第 ${d + 1} 天 ${dateLabel(addDays(t.start, d))}`])], p.day === null || p.day === undefined ? '' : p.day)}</select></label>
    <label>停留（分鐘）<input name="stay" type="number" inputmode="numeric" min="0" max="1440" required value="${p.stay ?? 60}"></label></div>
    <div class="two"><label>想去程度<select name="want">${opts(Object.entries(WANTS), wantOf(p))}</select></label><label>適合時段<select name="slot">${opts([['', '不限'], ...Object.entries(SLOTS).map(([k, v]) => [k, v[0]])], p.slot || '')}</select></label></div>
    <fieldset><legend>公休日（選填）</legend>${DAYS7.map(d => `<label class="chip"><input type="checkbox" name="closed" value="${d}"${(p.closed || []).includes(d) ? ' checked' : ''}><span>${dayName(d)}</span></label>`).join('')}</fieldset>
    <div><button type="button" class="btn wide" data-act="checkHours">用 Google 地圖確認營業時間</button><p class="hint">App 不會自動查營業時間，請看過 Google 地圖後自己填公休日。</p></div>
    <label>固定時間（有預約才填）<input name="fixed" type="time" value="${esc(p.fixed)}"></label>
    <label class="check"><input type="checkbox" name="food" data-change="food"${isFood(t, { ...p, name: p.name || '' }) ? ' checked' : ''}><span>這裡是吃飯的地方<small>排在用餐時間時，就不另外留時間。店名看得出是餐廳會自動勾。</small></span></label>
    <label>備註<textarea name="note" rows="2">${esc(p.note)}</textarea></label><p class="error" role="alert"></p>`, 'place', saved ? `<button type="button" class="btn danger" data-act="delPlace" data-id="${p.id}">刪除</button>` : '');
  ui.food = p.food ?? null;
  beginEdit(p, readPlace);
};
function guessFood() { const f = $('#sheet form[data-form=place]'); if (f && ui.food === null) f.elements.food.checked = FOOD_RE.test(f.elements.name.value); }
function readPlace(f) {
  const fd = new FormData(f), v = Object.fromEntries(fd), l = picked.place || {};
  return { food: ui.food, want: v.want, slot: v.slot, closed: fd.getAll('closed').map(Number).sort(), name: v.name.trim(), day: v.day === '' ? null : +v.day, stay: Math.round(+v.stay), fixed: v.fixed, note: v.note.trim(), lat: l.lat ?? null, lon: l.lon ?? null, address: l.address || '' };
}
function bookingSheet(b, preset) {
  const t = trip(), x = b || preset || { type: 'flight', title: '', date: t.start, lead: 150 };
  ui.editing = b ? b.id : null;
  const stop = b && t.places.find(p => p.bookingId === b.id);
  sheet(b ? '編輯訂位' : '新增訂位', `${stop && ticketOf(t, stop) ? `<div class="row acts"><button type="button" class="btn small" data-act="ticket" data-id="${stop.id}">${ticketLabel(t, stop)}</button></div>` : ''}
    <label>類型<select name="type" data-change="btype">${opts(Object.entries(BOOKING_TYPES).map(([k, v]) => [k, v.name]), x.type)}</select></label>
    <label><span data-for="flight">航班</span><span data-for="hotel">住宿名稱</span><span data-for="train">車次</span><span data-for="ticket food other">名稱</span><input name="title" required value="${esc(x.title)}"></label>
    <label>訂位代號<input name="code" autocomplete="off" value="${esc(x.code)}"></label>
    <div class="two"><label><span data-for="hotel">入住日</span><span data-for="flight train ticket food other">日期</span><input name="date" type="date" required value="${esc(x.date)}"></label>
      <label><span data-for="hotel">入住時間</span><span data-for="flight train">出發時間（當地）</span><span data-for="ticket food other">時間</span><input name="time" type="time" value="${esc(x.time)}"></label></div>
    <div class="two"><label data-for="hotel">退房日<input name="endDate" type="date" value="${esc(x.endDate)}"></label><label data-for="flight train">抵達日期（當地）<input name="arriveDate" type="date" value="${esc(x.arriveDate)}"></label>
      <label><span data-for="hotel">退房時間</span><span data-for="flight train">抵達時間（當地）</span><span data-for="ticket food other">結束時間</span><input name="endTime" type="time" value="${esc(x.endTime)}"></label></div>
    <p class="hint" id="arrHint" data-for="flight train"></p>
    ${locField('loc', '<span data-for="flight train">出發的機場或車站</span><span data-for="hotel ticket food other">位置</span>', x.loc)}
    <div data-for="flight train">${locField('loc2', '抵達的機場或車站', x.loc2)}</div>
    <label data-for="hotel">給司機看的當地語言地址<textarea name="localAddress" rows="2" placeholder="搜尋並選擇住宿後會自動填入">${esc(x.localAddress)}</textarea></label>
    <label>電話<input name="phone" type="tel" value="${esc(x.phone)}"></label>
    <label>相關網址（訂位或購票頁）<input name="url" inputmode="url" autocomplete="off" value="${esc(x.url)}"></label>
    <label data-for="flight train ticket food other">提早多久到（分鐘）<input name="lead" type="number" min="0" max="600" inputmode="numeric" value="${x.lead ?? 0}"></label>
    <label>備註<textarea name="note" rows="2">${esc(x.note)}</textarea></label><p class="error" role="alert"></p>`, 'booking', b ? `<button type="button" class="btn danger" data-act="delBooking" data-id="${b.id}">刪除</button>` : '');
  setType(x.type);
  ui.fromTicket = null;
  ui.arr = { orig: b || null, touched: false };
  updateArrive();
  beginEdit(b, readBooking);
}
function readBooking(f) {
  const v = Object.fromEntries(new FormData(f)), hotel = v.type === 'hotel', ride = isRide(v), num = Number(v.lead) || 0;
  return { type: v.type, title: v.title.trim(), code: v.code.trim(), date: v.date, time: v.time, endDate: hotel ? v.endDate : '', arriveDate: ride ? v.arriveDate : '', endTime: v.endTime, lead: hotel ? 0 : num,
    loc: picked.loc, loc2: ride ? picked.loc2 : null, localAddress: hotel ? v.localAddress.trim() : '', phone: v.phone.trim(), note: v.note.trim(), url: cleanUrl(v.url) };
}
// 抵達日期沒有自己改過時，跟著日期、時間和地點更新
function updateArrive() {
  const f = $('#sheet form');
  if (!f || f.dataset.form !== 'booking' || !isRide({ type: f.elements.type.value })) return;
  const el = f.elements, b = { type: el.type.value, date: el.date.value, time: el.time.value, endTime: el.endTime.value, loc: picked.loc, loc2: picked.loc2 }, o = ui.arr.orig;
  const sig = x => JSON.stringify([x.type, x.time, x.endTime, x.loc && [x.loc.lat, x.loc.lon], x.loc2 && [x.loc2.lat, x.loc2.lon]]);
  const kept = !!(o && o.arriveDate && sig(o) === sig(b)), ready = b.date && b.time && b.endTime;
  if (!ui.arr.touched && b.date) el.arriveDate.value = kept ? addDays(b.date, diffDays(o.date, o.arriveDate)) : ready ? guessArrive(b, trip()) : '';
  const back = ready && el.arriveDate.value && el.arriveDate.value + b.endTime < b.date + b.time;
  $('#arrHint').textContent = (ready && !ui.arr.touched && !kept ? '抵達日期是依時間推測的，請對照票面確認。' : '') + (back ? '抵達的當地時間比出發還早，只有往東跨時區才會這樣，請再確認。' : '');
}
const setType = type => $('#sheet').querySelectorAll('[data-for]').forEach(e => { e.hidden = !e.dataset.for.split(' ').includes(type); });

async function runSearch(key) {
  const box = $(`[data-loc="${key}"]`, $('#sheet')), q = $('input', box).value.trim(), ul = $('.results', box);
  if (!q) return;
  ul.innerHTML = '<li class="mute">搜尋中…</li>';
  try {
    const country = $('#sheet select[name=country]');
    const list = await searchPlaces(key === 'city' && country && country.value !== 'XX' && !parseCoords(q) ? `${q}, ${COUNTRIES[country.value].name}` : q, key === 'city' ? null : trip());
    if (!ul.isConnected) return;
    results[key] = list;
    ul.innerHTML = list.length ? list.map((r, i) => `<li><button type="button" data-act="pickLoc" data-key="${key}" data-i="${i}"><b>${esc(r.name || '座標位置')}</b><span>${esc(r.address || `${r.lat}, ${r.lon}`)}</span></button></li>`).join('') : '<li class="mute">找不到。試試當地語言或英文名稱，或貼上 Google 地圖網址。</li>';
  } catch { if (ul.isConnected) ul.innerHTML = '<li class="late">搜尋失敗，請檢查網路後再試一次。</li>'; }
}

/* ---------- 操作 ---------- */
const drop = (key, label) => el => mutate(() => { const t = trip(); t[key] = t[key].filter(x => x.id !== el.dataset.id); }, `已刪除${label}`, true);
const ACT = {
  tab(el) { showTab(el.dataset.tab); },
  askStay: () => closeAsk(),
  askDrop() { const then = askThen; closeAsk(); ui.snap = null; then(); },
  mapBig() { ui.bigMap = !ui.bigMap; render(); },
  dayMenu() {
    const t = trip(), lock = isLocked(t, ui.day), links = dayLinkItems(t, ui.day, '在 Google 地圖打開這天'), item = (act, name, note) => `<li><button type="button" data-act="menuDo" data-do="${act}"><b>${name}</b><span>${note}</span></button></li>`;
    sheet(`第 ${ui.day + 1} 天`, `<ul class="triplist">${stopsOf(t, ui.day).length ? item('gDay', '這天怎麼走', '每一段的班次和上下車站') : ''}
      ${item('lockDay', lock ? '解除鎖定' : '鎖定這天', lock ? '讓自動排程可以調整這天' : '自動排程不會動到這天')}
      ${t.meals ? item('mealDay', mealsOn(t, ui.day) ? '這天不留用餐時間' : '這天要留用餐時間', '中午和傍晚各 60 分鐘，整趟的開關在「旅程設定」') : ''}
      ${t.places.filter(p => !p.bookingId && hasLoc(p)).length > 1 ? item('region', '依區域重新排全部', '把相近的景點排在同一天，先預覽再套用') : ''}
      ${item('gImport', '從 Google 匯入地點', '貼上我的地圖網址、清單或店名')}</ul>${links ? `<ul class="triplist golist">${links}</ul>${gNote}` : ''}`);
  },
  menuDo(el) { const act = el.dataset.do; closeSheet(); ACT[act](el); },
  allDays() { ui.all = true; render(); $('.days').scrollLeft = 0; },
  move: el => moveSheet(need(trip().places, el.dataset.id)),
  moveTo(el) {
    const { id, day } = el.dataset, d = day === '' ? null : +day, t0 = trip(), p0 = need(t0.places, id);
    const ok = mutate(() => {
      const t = trip(), p = need(t.places, id);
      if (d === null) { t.places = t.places.filter(x => x !== p); p.day = null; t.places.push(p); return; }
      const stops = stopsOf(t, d).filter(x => x !== p), s = bestSpot(t, d, stops, p) || bestSpot(t, d, stops, p, false);
      setOrder(t, d, s.o);
    }, d === null ? `「${p0.name}」已移回想去清單` : `「${p0.name}」已移到第 ${d + 1} 天${closedOn(p0, addDays(t0.start, d)) ? '，但這天公休' : ''}`, true);
    if (ok) closeSheet();
  },
  region: () => regionSheet(),
  applyRegion() {
    const r = ui.region;
    if (!r || planSig(trip()) !== r.sig) { closeSheet(); return toast('行程剛剛有變動，請重新按一次「依區域重新排全部」'); }
    if (mutate(() => {
      const t = trip(), want = r.days.map(([d, ids]) => [d, ids.map(id => need(t.places, id))]), keep = new Set(want.flatMap(x => x[1])), days = r.days.map(x => x[0]);
      t.places.forEach(p => { if (days.includes(p.day) && !keep.has(p)) p.day = null; });
      want.forEach(([d, list]) => setOrder(t, d, list));
    }, '已依區域重新排好', true)) { ui.region = null; closeSheet(); }
  },
  day(el) { ui.all = false; ui.day = +el.dataset.day; render(); const b = $('.days [aria-current]'); b.focus({ preventScroll: true }); b.scrollIntoView({ block: 'nearest', inline: 'center' }); },
  goDay(el) { ui.y[ui.tab] = scrollY; ui.all = false; ui.day = +el.dataset.day; ui.tab = 'plan'; render(); },
  close: closeSheet,
  undo,
  clashMine() {
    let inc = {}; try { inc = parseDb(readRaw()); } catch { /* 對方的資料讀不到 */ }
    db.log = [...(inc.log || []), ...(db.log || [])]; db.seq = Math.max(inc.seq || 0, db.seq || 0);
    if (!save()) return toast('儲存失敗：瀏覽器空間不足');
    clash = null; endClash('已留下這個分頁的內容');
  },
  clashTheirs() { const raw = readRaw(); try { db = parseDb(raw); } catch { return toast('讀不到另一個分頁的資料'); } baseStr = raw; clash = null; endClash('已改用另一個分頁的內容'); },
  tipOff(el) {
    const k = el.dataset.tip;
    if (k === 'snooze') (tips.snooze ||= {})[trip().id] = Date.now() + 7 * 864e5; else tips[k] = !tips[k];
    store('tp-tips', tips);
    if ($('#sheet').open) ACT.trips(); else render();
  },
  arriveOk(el) { mutate(() => { const b = need(trip().bookings, el.dataset.id); if (!b.arriveDate) b.arriveDate = el.dataset.date; }, '已確認抵達日期', true); },
  newTrip: () => tripSheet(), editTrip: () => tripSheet(trip()),
  trips() {
    sheet('我的旅程', `<ul class="triplist">${db.trips.map(t => `<li><button type="button" data-act="useTrip" data-id="${t.id}"${t === trip() ? ' aria-current="true"' : ''}><b>${esc(t.name)}</b><span>${dateLabel(t.start)} – ${dateLabel(t.end)}</span></button></li>`).join('')}</ul>
      <div class="stack"><button type="button" class="btn main" data-act="newTrip">建立新旅程</button><button type="button" class="btn" data-act="exportTrip" data-photos="1">匯出，含照片</button><button type="button" class="btn" data-act="exportTrip">匯出，不含照片</button><button type="button" class="btn" data-act="importTrip">匯入備份檔</button></div>
      <p class="hint">資料只存在這個瀏覽器。清除瀏覽資料會一併刪除，請定期匯出備份。${tips.backupOff ? '<button type="button" class="link" data-act="tipOff" data-tip="backupOff">重新開啟備份提醒</button>' : ''}</p>${isIosSafari() ? `<div class="notice tip">${iosSteps(true)}</div>` : ''}`);
  },
  useTrip(el) { if (mutate(() => { need(db.trips, el.dataset.id); setCur(el.dataset.id); })) closeSheet(); },
  delTrip() { const id = ui.editing; if (mutate(() => { db.trips = db.trips.filter(t => t.id !== id); setCur(db.trips[0] ? db.trips[0].id : null); }, '已刪除旅程', true)) closeSheet(); },
  importTrip() {
    const f = document.createElement('input'); f.type = 'file'; f.accept = '.json,application/json';
    f.onchange = async () => { if (f.files[0]) importText(await f.files[0].text()); };
    f.click();
  },
  sample() { askPersist(); mutate(() => { const t = sampleTrip(); db.trips.push(t); setCur(t.id); ui.tab = 'plan'; }); },
  addPlace(el) { placeSheet({ day: el.dataset.day === '' ? null : +el.dataset.day }); },
  editPlace(el) { placeSheet(need(trip().places, el.dataset.id)); },
  delPlace(el) { if (drop('places', '地點')(el)) closeSheet(); },
  toDay(el) { mutate(() => { const t = trip(), p = need(t.places, el.dataset.id); t.places = t.places.filter(x => x !== p); p.day = ui.day; t.places.push(p); }, `已排入第 ${ui.day + 1} 天${closedOn(need(trip().places, el.dataset.id), addDays(trip().start, ui.day)) ? '，但這天公休' : ''}`, true); },
  lockDay() { const on = !isLocked(trip(), ui.day); mutate(() => { const l = trip().locked; if (on) l[ui.day] = true; else delete l[ui.day]; }, on ? `第 ${ui.day + 1} 天已鎖定` : `第 ${ui.day + 1} 天已解除鎖定`); },
  mealDay() { const on = mealsOn(trip(), ui.day); mutate(() => { const m = trip().noMeals; if (on) m[ui.day] = true; else delete m[ui.day]; }, `第 ${ui.day + 1} 天${on ? '不留' : '會留'}用餐時間`, true); },
  checkHours() {
    const name = $('#sheet form').elements.name.value.trim(), l = picked.place || {};
    if (!name) return toast('請先填名稱');
    window.open('https://www.google.com/maps/search/?' + new URLSearchParams({ api: 1, query: `${name} ${l.address && l.address !== '地圖上選的位置' ? l.address : trip().city}`.trim() }), '_blank', 'noopener');
  },
  live(el) {
    const { k, id, n, prev, leg, arrive } = el.dataset, now = nowOn(trip());
    const name = need(trip().places, id).name, msg = { in: `已記錄 ${now.time} 到 ${name}`, out: `已記錄 ${now.time} 離開 ${name}`, lateIn: `後面的行程順延 ${n} 分`, lateOut: `後面的行程順延 ${n} 分`, skip: `今天跳過 ${name}`, unskip: `已恢復 ${name}` }[k];
    mutate(() => {
      const t = trip(), rec = { ...(t.live[now.date] || {}) }, r = { ...(rec[id] || {}) };
      need(t.places, id);
      if (k === 'in') {
        r.in = now.min; delete r.lateIn; delete r.lateOut;
        if (prev && rec[prev] && rec[prev].out == null) rec[prev] = { ...rec[prev], out: Math.max(rec[prev].in, now.min - leg) };
      } else if (k === 'out') { r.in ??= Math.min(now.min, +arrive); r.out = now.min; }
      else if (k === 'skip') r.skip = true;
      else if (k === 'unskip') delete r.skip;
      else r[k] = (r[k] || 0) + +n;
      if (Object.keys(r).length) rec[id] = r; else delete rec[id];
      t.live = { [now.date]: rec };   // 只留今天的
    }, msg, true);
  },
  liveReset() { const d = nowOn(trip()).date; mutate(() => { delete trip().live[d]; }, '已回到原本的計畫', true); },
  sortDay() {
    if (isLocked(trip(), ui.day)) return toast('這天已鎖定，請先解除鎖定');
    const t = trip(), before = schedule(t, ui.day, null), order = bestOrder(t, ui.day);
    if (order.every((p, i) => p === before.rows[i].stop)) return toast('目前的順序已經是最順的');
    const after = schedule(t, ui.day, null, order), saved = before.km - after.km;
    mutate(() => setOrder(t, ui.day, order), before.lateSum > after.lateSum ? '已重排，趕得上預約時間' : saved > .1 ? `已重排，估計少走 ${saved.toFixed(1)} 公里` : '已重排', true);
  },
  planAll() {
    const t = trip();
    const todo = wishOf(t).filter(p => wantOf(p) !== 'backup');
    if (!todo.length) return toast('清單裡只有備案，備案不會自動排');
    if (!todo.some(p => hasLoc(p) || wantOf(p) === 'must')) return toast('想去清單的地點都還沒設定位置，無法分配');
    let r;
    if (!mutate(() => { r = planAll(trip(), Math.max(0, todayIndex(trip()))); }, '', true)) return;
    const rest = [r.left ? `${r.left} 個「想去」因時間不夠、公休、鎖定或沒有位置留在清單` : '', r.backup ? `${r.backup} 個備案沒有自動排` : ''].filter(Boolean).join('，');
    if (r.missed.length) sheet('自動分配結果', `<p>已排入 ${r.placed} 個地點${rest ? `，${rest}` : ''}。</p><div class="alert"><b>${r.missed.length} 個必去排不進去</b><ul class="steps">${r.missed.map(m => `<li>${esc(m.name)}：${esc(m.why)}</li>`).join('')}</ul></div>`);
    toast(`已排入 ${r.placed} 個地點${rest ? `，${rest}` : ''}`, true);
  },
  addBooking: () => bookingSheet(), editBooking: el => bookingSheet(need(trip().bookings, el.dataset.id)),
  delBooking(el) { if (mutate(() => { const t = trip(), id = el.dataset.id; t.bookings = t.bookings.filter(b => b.id !== id); t.places = t.places.filter(p => p.bookingId !== id); }, '已刪除訂位', true)) closeSheet(); },
  delPack: drop('packing', '行李'), delTodo: drop('todos', '待辦'), delExpense: drop('expenses', '花費'),
  delContact(el) { mutate(() => { const s = trip().safety; s.contacts = s.contacts.filter(c => c.id !== el.dataset.id); }, '已刪除聯絡人', true); },
  packSuggest() {
    const t = trip(), key = x => x.replace(/ \d+ .*/, ''), have = new Set(t.packing.map(p => key(p.text))), add = packingFor(t, wxSummary(t)).filter(p => !have.has(key(p.text)));
    if (!add.length) return toast('建議的行李都已經在清單裡');
    mutate(() => trip().packing.push(...add), `已補上 ${add.length} 項`, true);
  },
  search: el => runSearch(el.dataset.key),
  async pickLoc(el) {
    const { key, i } = el.dataset, r = results[key][i], box = el.closest('.loc'), form = $('#sheet form');
    picked[key] = { name: r.name, address: r.address, lat: r.lat, lon: r.lon };
    $('.results', box).innerHTML = ''; $('.picked', box).innerHTML = pickedText(key); updateArrive();
    const nameEl = key === 'place' ? form.elements.name : key === 'loc' && !['flight', 'train'].includes(form.elements.type.value) ? form.elements.title : null;
    if (nameEl && !nameEl.value) { nameEl.value = r.name; guessFood(); }
    const la = form.elements.localAddress;
    if (key === 'loc' && la && form.elements.type.value === 'hotel') {
      try { const a = await localAddress(r.osm, COUNTRIES[trip().country].lang); if (a && la.isConnected) la.value = a; } catch { toast('當地語言地址讀取失敗，請自己填入'); }
    }
  },
  clearLoc(el) { picked[el.dataset.key] = null; $('.picked', el.closest('.loc')).innerHTML = pickedText(el.dataset.key); updateArrive(); },
  driver(el) {
    const b = need(trip().bookings, el.dataset.id), addr = b.localAddress || (b.loc && b.loc.address);
    sheet(b.title, `<p class="driver" lang="${COUNTRIES[trip().country].lang}">${esc(addr || '還沒有地址，請在訂位裡填入。')}</p>${b.phone ? `<a class="btn wide" href="tel:${esc(b.phone.replace(/[^+\d]/g, ''))}">打給住宿 ${esc(b.phone)}</a>` : ''}`);
  },
  async copy(el) { try { await navigator.clipboard.writeText(el.dataset.text); toast('已複製訂位代號'); } catch { toast('無法複製，請長按選取'); } },
};
function endClash(msg) { document.querySelectorAll('.clash').forEach(e => e.remove()); toast(msg); render(); }
const FORM = {
  none() {},
  trip(f) {
    const old = ui.editing && need(db.trips, ui.editing), err = $('.error', f);
    const v = old ? { ...tripView(old), ...mergeEdit(tripView(old), readTrip(f)) } : readTrip(f), { city, names } = v;
    if (v.end < v.start) return void (err.textContent = '回國日不能早於出發日。');
    if (diffDays(v.start, v.end) > 89) return void (err.textContent = '一趟旅程最多 90 天。');
    if (!city) return void (err.textContent = '請搜尋並選擇主要城市，天氣和地圖才知道要看哪裡。');
    const c = COUNTRIES[v.country], had = old ? old.people : [];
    const gone = had.filter(p => !names.includes(p.name)), added = names.filter(n => !had.some(p => p.name === n));
    const rename = gone.length === 1 && added.length === 1, keep = old && !rename && gone.find(p => usedPerson(old, p.id));
    if (keep) return void (err.textContent = `${keep.name}有分帳紀錄，不能移除。請先刪除或修改相關花費。`);
    const id = old ? old.id : uid(), moved = !old || old.lat !== city.lat || old.lon !== city.lon;
    if (!old) askPersist();
    const ok = mutate(() => {
      const base = old ? need(db.trips, id) : { id, places: [], bookings: [], expenses: [], notes: [], settles: [], phrases: [], dayStart: {}, locked: {}, live: {}, noMeals: {}, tickets: [], safety: { blood: '', allergy: '', meds: '', insurance: '', contacts: [] }, people: [] };
      if (!old || base.country !== v.country) { base.cur = c.cur; base.tz = c.tz; }
      const oldStart = base.start;
      Object.assign(base, { name: v.name, country: v.country, city: city.name, lat: city.lat, lon: city.lon, start: v.start, end: v.end, budget: v.budget, meals: v.meals,
        people: names.map(n => base.people.find(p => p.name === n) || (rename && Object.assign(need(base.people, gone[0].id), { name: n })) || { id: uid(), name: n, passport: '' }) });
      if (!old) { base.todos = todoTemplate(base); base.packing = packingFor(base); db.trips.push(base); setCur(id); ui.tab = 'plan'; }
      else if (oldStart !== base.start) { const n = diffDays(oldStart, base.start); base.todos.forEach(x => { if (x.due && !x.done) x.due = addDays(x.due, n); }); }
      resyncTrip(base);
    }, old ? '已更新旅程' : '旅程建立好了，開始加入地點');
    if (!ok) return;
    closeSheet();
    if (moved) fetchTz(city.lat, city.lon).then(tz => { const x = byId(db.trips, id); if (x && tz && x.tz !== tz) { quiet(() => { need(db.trips, id).tz = tz; }); softRender(); } }).catch(() => {});
  },
  place(f) {
    const id = ui.editing, now = readPlace(f);
    const ok = mutate(() => {
      const t = trip(), old = id && need(t.places, id), v = old ? { ...now, ...old, ...mergeEdit(old, now) } : now, p = old || { id: uid(), mode: 'auto', lead: 0, out: null };
      if (!old || old.day !== v.day) { t.places = t.places.filter(x => x !== p); t.places.push(p); }
      Object.assign(p, v);
      if (v.day !== null && ui.tab === 'plan') ui.day = v.day;
    }, id ? '已更新地點' : now.day === null ? '已收藏' : `已加入第 ${now.day + 1} 天`);
    if (ok) closeSheet();
  },
  booking(f) {
    const id = ui.editing, err = $('.error', f), now = readBooking(f), cur = id && need(trip().bookings, id);
    const v = cur ? { ...cur, ...mergeEdit(cur, now) } : now, link = id ? null : ui.fromTicket;
    if (f.elements.url.value.trim() && !now.url) return void (err.textContent = '網址格式不對，請貼上 http 或 https 開頭的網址。');
    if (link && (v.date < trip().start || v.date > trip().end)) return void (err.textContent = '日期不在旅程內，請檢查一次。');
    if (v.type === 'hotel' && (!v.endDate || v.endDate <= v.date)) return void (err.textContent = '請填退房日，而且要晚於入住日。');
    if (isRide(v)) {
      if (!v.arriveDate) v.arriveDate = now.arriveDate;   // 看過推測的日期後按儲存，就算確認
      if (v.arriveDate && (diffDays(v.date, v.arriveDate) < -1 || diffDays(v.date, v.arriveDate) > 3)) return void (err.textContent = '抵達日期和出發日期差太多，請檢查一次。');
    }
    let inTrip;
    if (!mutate(() => {
      const t = trip(), b = id ? need(t.bookings, id) : { id: uid() };
      Object.assign(b, v);
      if (!id) t.bookings.push(b);
      if (link) linkTicket(t, b, link);
      inTrip = syncBooking(t, b);
    })) return;
    closeSheet();
    toast(inTrip ? '已儲存，並排進當天行程' : '已儲存。日期不在旅程內，所以沒有排進行程');
  },
  todo(f) { const v = Object.fromEntries(new FormData(f)); mutate(() => trip().todos.push({ id: uid(), text: v.text.trim(), due: v.due, done: false }), '已加入待辦'); },
  pack(f) { mutate(() => trip().packing.push({ id: uid(), cat: '自訂', text: f.elements.text.value.trim(), done: false }), '已加入行李'); },
  rate(f) { const n = Number(f.elements.rate.value), c = trip().cur; mutate(() => { if (n > 0) db.manual[c] = n; else { delete db.manual[c]; rateFail = false; } }, n > 0 ? '已套用自訂匯率' : '已改用網路匯率'); },
  contact(f) { const v = Object.fromEntries(new FormData(f)); mutate(() => trip().safety.contacts.push({ id: uid(), name: v.name.trim(), phone: v.phone.trim() }), '已加入聯絡人'); },
  safety(f) {   // 只寫入改過的欄位，不蓋掉別的分頁剛存的其他欄位
    const v = {};
    for (const e of f.elements) if (e.name && e.value !== e.defaultValue) {
      if (e.dataset.from !== undefined && e.dataset.from !== e.defaultValue) {
        e.dataset.from = e.defaultValue;
        return complain(`另一個分頁剛把「${e.closest('label').firstChild.textContent}」改成「${e.defaultValue || '空白'}」。確定要用你填的，請再按一次儲存。`);
      }
      v[e.name] = e.value;
    }
    mutate(() => Object.assign(trip().safety, v), '已儲存');
  },
};
const CHANGE = {
  dayStart(el) { if (el.value) mutate(() => { trip().dayStart[ui.day] = el.value; }); },
  mode(el) { mutate(() => { need(trip().places, el.dataset.id).mode = el.value; }); },
  passport(el) { mutate(() => { need(trip().people, el.dataset.id).passport = el.value; }); },
  todo(el) { mutate(() => { need(trip().todos, el.dataset.id).done = el.checked; }); },
  pack(el) { mutate(() => { need(trip().packing, el.dataset.id).done = el.checked; }); },
  food(el) { ui.food = el.checked; },
  btype(el) { setType(el.value); $('#sheet form').elements.lead.value = BOOKING_TYPES[el.value].lead; updateArrive(); },
};

// 所有操作都從這裡進來：先同步別的分頁的修改，再執行
function run(fn, el) {
  try {
    const changed = pull(), where = el && (el.closest('#sheet') ? ui.sheetTrip : el.closest('#view') ? $('#view').dataset.trip : '');
    if (where && !byId(db.trips, where) && el.dataset.act !== 'close') throw new Gone('這趟旅程已經在另一個分頁刪除，所以沒有儲存。');
    fn(el);
    if (changed) softRender();
  } catch (e) {
    if (!(e instanceof Gone || e instanceof Conflict)) throw e;
    complain(e.message); softRender();
  }
}
function convert(k) {
  const r = twdPer(trip().cur), a = $('#fx1'), b = $('#fx2');
  if (!r || !a) return;
  if (k === 'fx1') b.value = a.value === '' ? '' : +(a.value * r).toFixed(2); else a.value = b.value === '' ? '' : +(b.value / r).toFixed(2);
}
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act, go = () => run(ACT[act], el);
  if (LEAVES.includes(act) && el.closest('#sheet') && sheetDirty()) askLeave(go); else go();
});
document.addEventListener('submit', e => {
  const f = e.target.closest('[data-form]');
  if (!f) return;
  e.preventDefault();
  submitting = f.closest('#view') ? f : null;
  try { run(FORM[f.dataset.form], f); } finally { submitting = null; }
});
document.addEventListener('change', e => { const k = e.target.dataset.change; if (k) run(CHANGE[k], e.target); });
document.addEventListener('input', e => {
  const k = e.target.dataset.input;
  if (k) { ui.fx = { trip: trip().id, k, v: e.target.value }; convert(k); }
  if (e.target.name === 'name') guessFood();
  if (e.target.closest('#sheet form[data-form=booking]')) { if (e.target.name === 'arriveDate') ui.arr.touched = !!e.target.value; updateArrive(); }
});
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.dataset.search && !e.isComposing) { e.preventDefault(); runSearch(e.target.dataset.search); }
  const g = e.target.closest && e.target.closest('.grip');
  if (g && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
    e.preventDefault();
    const id = g.dataset.id;
    run(() => {
      const t = trip(), list = stopsOf(t, ui.day), i = list.findIndex(p => p.id === id), j = i + (e.key === 'ArrowUp' ? -1 : 1);
      if (i < 0 || j < 0 || j >= list.length) return;
      [list[i], list[j]] = [list[j], list[i]];
      mutate(() => setOrder(t, ui.day, list), `移到第 ${j + 1} 站`);
      const el = $(`.grip[data-id="${id}"]`); if (el) el.focus();
    });
  }
});

/* ---------- 拖拉排序 ---------- */
document.addEventListener('pointerdown', e => {
  const g = e.target.closest('.grip');
  if (!g || e.button) return;
  e.preventDefault(); g.focus({ preventScroll: true });
  const li = g.closest('li'), ol = li.parentElement;
  let base = e.clientY + scrollY;
  dragging = true; li.classList.add('drag'); ol.classList.add('dragging');
  const move = ev => {
    if (ev.clientY < 90) scrollBy(0, -12); else if (ev.clientY > innerHeight - 110) scrollBy(0, 12);
    const y = ev.clientY + scrollY;
    li.style.transform = '';
    for (;;) {
      const prev = li.previousElementSibling, next = li.nextElementSibling, box = x => { const r = x.getBoundingClientRect(); return r.top + scrollY + r.height / 2; };
      const before = li.offsetTop;
      if (prev && y < box(prev)) ol.insertBefore(li, prev);
      else if (next && y > box(next)) ol.insertBefore(next, li);
      else break;
      base += li.offsetTop - before;
    }
    li.style.transform = `translateY(${y - base}px)`;
  };
  const done = ev => {
    removeEventListener('pointermove', move); removeEventListener('pointerup', done); removeEventListener('pointercancel', done);
    dragging = false;
    const ids = [...ol.children].map(x => x.dataset.id);
    run(() => {
      const t = trip(), now = stopsOf(t, ui.day), order = ids.map(id => byId(now, id)).filter(Boolean);
      order.push(...now.filter(p => !order.includes(p)));   // 拖拉途中別的分頁新增的地點接在後面
      if (ev.type === 'pointercancel' || order.every((p, i) => p === now[i])) return render();
      mutate(() => setOrder(t, ui.day, order), '已調整順序，時間重新計算', true);
    });
  };
  addEventListener('pointermove', move); addEventListener('pointerup', done); addEventListener('pointercancel', done);
});

/* ---------- 範例 ---------- */
function sampleTrip() {
  const start = addDays(nowIn('Asia/Taipei').date, 5);
  const t = { id: uid(), name: '東京範例', country: 'JP', city: '東京', lat: 35.6812, lon: 139.7671, tz: 'Asia/Tokyo', cur: 'JPY', start, end: addDays(start, 3), budget: 40000, dayStart: {}, people: [{ id: uid(), name: '我', passport: '' }], places: [], bookings: [], expenses: [], notes: [], settles: [], phrases: [], locked: {}, live: {}, meals: true, noMeals: {}, tickets: [], safety: { blood: '', allergy: '', meds: '', insurance: '', contacts: [] } };
  const add = (day, name, lat, lon, stay, fixed = '') => t.places.push({ id: uid(), name, address: '', lat, lon, day, stay, fixed, lead: 0, mode: 'auto', note: '', out: null, want: 'want', closed: [], slot: '' });
  add(1, '淺草寺', 35.7148, 139.7967, 75); add(1, '澀谷十字路口', 35.6595, 139.7005, 45); add(1, '東京晴空塔', 35.7101, 139.8107, 90); add(1, '明治神宮', 35.6764, 139.6993, 60);
  add(null, '築地場外市場', 35.6655, 139.7707, 75); add(null, '東京鐵塔', 35.6586, 139.7454, 60); add(null, '上野公園', 35.7156, 139.7745, 75); add(null, '新宿御苑', 35.6852, 139.7101, 90);
  const tpe = { name: '桃園機場', address: '桃園國際機場', lat: 25.0797, lon: 121.2342 }, nrt = { name: '成田機場', address: '成田國際機場', lat: 35.7720, lon: 140.3929 };
  const b = x => t.bookings.push({ id: uid(), code: '', endDate: '', loc2: null, localAddress: '', phone: '', note: '', lead: 0, ...x });
  b({ type: 'flight', title: '去程（範例航班）', code: 'SAMPLE', date: start, time: '09:00', arriveDate: start, endTime: '13:10', lead: 150, loc: tpe, loc2: nrt });
  b({ type: 'hotel', title: '範例旅館（上野）', date: start, time: '15:00', endDate: t.end, endTime: '11:00', loc: { name: '上野站附近', address: '東京都台東区上野7丁目', lat: 35.7118, lon: 139.7780 }, localAddress: '東京都台東区上野7丁目（範例）' });
  b({ type: 'flight', title: '回程（範例航班）', date: t.end, time: '18:00', arriveDate: t.end, endTime: '21:00', lead: 150, loc: nrt, loc2: tpe });
  t.todos = todoTemplate(t); t.packing = packingFor(t); resyncTrip(t);
  return t;
}

setInterval(() => { if (ui.tab === 'today' && trip() && !document.hidden) softRender(); }, 60000);
document.addEventListener('visibilitychange', () => { if (document.hidden) captureDrafts(); else { pull(); softRender(); } });
addEventListener('storage', e => { if ((e.key === DB_KEY || e.key === null) && pull()) softRender(); });
