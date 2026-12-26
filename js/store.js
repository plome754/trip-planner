// 儲存：讀寫資料、多分頁同步、表單草稿、備份與 iPhone 提醒。
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch { return d; } };
const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };

/* ---------- 主資料 ---------- */
const DB_KEY = 'tp-db', LOG_MAX = 60;
class Gone extends Error { constructor(m) { super(m || '這筆資料已經在另一個分頁刪除，所以沒有儲存。'); } }
const byId = (list, id) => list.find(x => x.id === id);
const need = (list, id) => { const x = byId(list, id); if (!x) throw new Gone(); return x; };
const readRaw = () => { try { return localStorage.getItem(DB_KEY); } catch { return null; } };
// 舊資料缺少的欄位在這裡補預設值
function parseDb(raw) {
  const d = JSON.parse(raw);
  if (!d || !Array.isArray(d.trips)) throw new Error('db');
  d.manual ||= {};
  d.trips.forEach(t => {
    for (const k of ['people', 'places', 'bookings', 'packing', 'todos', 'expenses', 'notes', 'settles', 'phrases', 'tickets']) t[k] ||= [];
    t.dayStart ||= {}; t.locked ||= {}; t.live ||= {}; t.meals = t.meals === true; t.noMeals ||= {};   // 舊旅程預設不留用餐時間
    t.places.forEach(p => { p.want ||= 'want'; p.closed ||= []; p.slot ||= ''; p.url ||= ''; p.food ??= null; });
    t.bookings.forEach(b => { b.url ||= ''; if (isRide(b)) b.arriveDate ||= ''; });
  });
  return d;
}
let dbBroken = false, baseStr = readRaw(), clash = null, lastSave = null, undoState = null;
let db = { trips: [], cur: null, rates: null, manual: {} };
if (baseStr) {
  try { db = parseDb(baseStr); }
  catch { dbBroken = true; try { localStorage.setItem('tp-db-broken', baseStr); } catch { /* 留不下副本就算了 */ } }
}
const lastRev = d => (d.log || [])[(d.log || []).length - 1];

// 空間不足時，先丟掉可以重新查的路線、班次和天氣，再存一次行程
function putDb(s) {
  try { localStorage.setItem(DB_KEY, s); return true; } catch { /* 清出空間再試 */ }
  try { for (const k of ['tp-routes', 'tp-transit', 'tp-wx']) localStorage.removeItem(k); localStorage.setItem(DB_KEY, s); return true; } catch { return false; }
}
function save() {
  const { log, seq } = db;
  db.log = [...(log || []), uid()].slice(-LOG_MAX); db.seq = (seq || 0) + 1;
  const s = JSON.stringify(db);
  if (!putDb(s)) { db.log = log; db.seq = seq; return false; }
  baseStr = s;
  return true;
}
const mergeDb = (base, mine, theirs) => {
  const m = merge3({ trips: base.trips, manual: base.manual || {} }, { trips: mine.trips, manual: mine.manual || {} }, { trips: theirs.trips, manual: theirs.manual || {} });
  return { ...theirs, trips: m.trips, manual: m.manual };
};
// 別的分頁存過檔時，先拿最新資料再動手。每次操作前、收到通知、切回分頁時都會執行。
function pull() {
  if (clash) return false;
  const raw = readRaw();
  if (raw === null || raw === baseStr) return false;   // 被清空時保留記憶體裡的資料，下次存檔會寫回去
  let inc;
  try { inc = parseDb(raw); } catch { return false; }
  const mine = lastSave && lastSave.rev, log = inc.log || [];   // 只需要保護這個分頁自己存過的修改
  if (!mine || log.includes(mine) || (inc.seq || 0) > (db.seq || 0) + LOG_MAX - 1) { db = inc; baseStr = raw; return true; }
  // 走到這裡代表對方存檔時沒看到我上一次的修改
  if (lastSave.parent ? log.includes(lastSave.parent) : log.length <= 1) {
    try {
      const merged = mergeDb(parseDb(lastSave.before), db, inc), keep = db;
      merged.log = [...log, ...db.log.filter(r => !log.includes(r))]; merged.seq = Math.max(inc.seq || 0, db.seq || 0);
      db = merged;
      if (save()) { lastSave = { rev: lastRev(db), parent: lastRev(inc), before: raw }; return true; }
      db = keep;
    } catch (e) { if (!(e instanceof Conflict)) throw e; }
  }
  clash = true;
  const body = $('#sheet').open && $('#sheet .sbody');
  if (body) body.insertAdjacentHTML('afterbegin', clashHtml());
  return true;
}
const clashHtml = () => `<div class="alert clash"><b>另一個分頁存了不同的內容</b><p>兩邊沒辦法自動合併，所以先停止儲存，避免蓋掉任何一邊。請選擇要留下哪一份。</p><div class="row"><button type="button" class="btn small" data-act="clashMine">留下這個分頁的</button><button type="button" class="btn small" data-act="clashTheirs">改用另一個分頁的</button></div></div>`;
function commit(fn) {
  const before = JSON.stringify(db), parent = lastRev(db);
  try { fn(); } catch (e) { db = parseDb(before); throw e; }
  if (!save()) { db = parseDb(before); return null; }
  lastSave = { rev: lastRev(db), parent, before };
  return before;
}
// 背景更新（匯率、時區）用，不跳訊息
const quiet = fn => { pull(); if (!clash) commit(fn); };

// 成功回傳 true。沒存成功時資料會退回原狀，表單內容保留。
function mutate(fn, msg, canUndo) {
  pull();
  if (clash) { complain('另一個分頁存了不同的內容，請先選擇要留下哪一份。'); softRender(); return false; }
  const cur = ui.cur;
  let before;
  try { before = commit(fn); }
  catch (e) { ui.cur = cur; if (!(e instanceof Gone || e instanceof Conflict)) throw e; complain(e.message); render(); return false; }
  if (before === null) { ui.cur = cur; complain('儲存失敗：瀏覽器空間不足或禁止儲存。你填的內容還在。'); render(); return false; }
  undoState = canUndo ? { before, after: baseStr, cur } : null;
  if (submitting) submitting.dataset.done = '1';
  if (msg) toast(msg, canUndo);
  render();
  return true;
}
function undo() {
  if (!undoState || clash) return;
  const u = undoState; undoState = null;
  if ($('#sheet').open && $('#sheet form').dataset.form === 'none') closeSheet();
  $('#toast').classList.remove('on');
  try {
    // 只退回這一步，保留別的分頁後來的修改
    const back = mergeDb(parseDb(u.after), parseDb(u.before), db);
    const old = commit(() => { db = back; });
    if (old === null) return toast('復原失敗：瀏覽器空間不足');
    ui.cur = u.cur;
  } catch (e) { if (!(e instanceof Conflict)) throw e; toast('另一個分頁已經改過同一筆資料，無法復原'); }
  render();
}
function complain(msg) {
  const box = $('#sheet').open && $('#sheet .error');
  if (box) { box.textContent = msg; box.scrollIntoView({ block: 'nearest' }); } else toast(msg);
}

/* ---------- 編輯視窗：只寫入改過的欄位 ---------- */
const same = (a, b) => JSON.stringify(a ?? '') === JSON.stringify(b ?? '');
// rec：打開時的資料；read：把表單讀成欄位的函式
function beginEdit(rec, read) {
  ui.edit = rec && rec.id ? { base: JSON.parse(JSON.stringify(rec)), start: read($('#sheet form')) } : null;
}
function mergeEdit(cur, now) {
  const e = ui.edit, out = {};
  if (!e) return now;
  for (const k in now) {
    if (same(now[k], e.start[k])) continue;
    if (!same(cur[k], e.base[k]) && !same(cur[k], now[k])) throw new Conflict('另一個分頁剛改過同一個欄位，為了不蓋掉它，這次沒有儲存。請先記下你的修改，關掉視窗重新打開再改。');
    out[k] = now[k];
  }
  return out;
}

/* ---------- 頁內表單草稿 ---------- */
let submitting = null, drafts = {};
try { drafts = JSON.parse(sessionStorage.getItem('tp-drafts')) || {}; } catch { /* 沒有草稿 */ }
const viewForms = () => document.querySelectorAll('#view form[data-form]');
const draftKey = f => `${$('#view').dataset.trip}|${f.dataset.form}`;
const startOption = s => ([...s.options].find(o => o.defaultSelected) || s.options[0] || {}).value;
function captureDrafts() {
  viewForms().forEach(f => {
    const d = {};
    if (!f.dataset.done) for (const e of f.elements) {
      if (!e.name) continue;
      if (e.type === 'checkbox') { if (e.checked !== e.defaultChecked) (d[e.name] ||= {})[e.value] = e.checked; }
      else if (e.tagName === 'SELECT') { if (e.value !== startOption(e)) d[e.name] = e.value; }
      else if (e.value !== e.defaultValue) { d[e.name] = e.value; (d._from ||= {})[e.name] = e.dataset.from ?? e.defaultValue; }
    }
    if (Object.keys(d).length) drafts[draftKey(f)] = d; else delete drafts[draftKey(f)];
  });
  try { sessionStorage.setItem('tp-drafts', JSON.stringify(drafts)); } catch { /* 只留在記憶體 */ }
}
function restoreDrafts() {
  viewForms().forEach(f => {
    const d = drafts[draftKey(f)];
    if (d) for (const e of f.elements) {
      if (!e.name || !Object.hasOwn(d, e.name)) continue;
      const v = d[e.name];
      if (e.type === 'checkbox') { if (Object.hasOwn(v, e.value)) e.checked = v[e.value]; }
      else if (e.tagName !== 'SELECT' || [...e.options].some(o => o.value === v)) { e.value = v; if (d._from && d._from[e.name] !== undefined) e.dataset.from = d._from[e.name]; }
    }
  });
  if (ui.fx && ui.fx.trip === $('#view').dataset.trip && $('#' + ui.fx.k)) { $('#' + ui.fx.k).value = ui.fx.v; convert(ui.fx.k); }
}
addEventListener('pagehide', captureDrafts);

/* ---------- 防止資料被瀏覽器清掉 ---------- */
const askPersist = () => { try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); } catch { /* 不支援 */ } };
if (db.trips.length) askPersist();   // 更新前就有旅程的人也補要一次
const tips = load('tp-tips', {}), backups = load('tp-backup', {});
function isIosSafari(n = navigator) {
  const ua = n.userAgent, ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && n.maxTouchPoints > 1);
  return ios && /Safari\//.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|DuckDuckGo|Line\/|FBAN|FBAV|Instagram/.test(ua) && !n.standalone && !matchMedia('(display-mode: standalone)').matches;
}
const iosSteps = has => `<b>請把 App 加到主畫面再使用</b><p>在 Safari 分頁裡，太久沒開時 iPhone 可能會自動清掉資料。</p>
  <ol class="steps">${has ? '<li>先按下面的「匯出備份」，把檔案存到「檔案」App。</li>' : ''}<li>按 Safari 的「分享」按鈕，選「加入主畫面」。</li><li>之後都從主畫面的「旅程表」圖示打開。</li>${has ? '<li>在主畫面版按「匯入備份檔」，選剛才的檔案。</li>' : ''}</ol>
  <p>主畫面版和 Safari 的資料<b>不互通</b>${has ? '，沒有匯入的話，主畫面版會是空的' : '，請加到主畫面後再開始輸入'}。</p>`;
const textHash = s => { let h = 5381; for (let i = 0; i < s.length; i++) h = (h * 33 ^ s.charCodeAt(i)) >>> 0; return h.toString(36) + s.length; };
const tripHash = t => textHash(JSON.stringify(t));
const madeAt = t => { const n = parseInt(t.id.slice(0, 8), 36); return n > 15e11 && n <= Date.now() ? n : 0; };   // 編號開頭就是建立時間
function markBackup(t) { backups[t.id] = { at: Date.now(), hash: tripHash(t) }; store('tp-backup', backups); }
function backupDue(t, now = Date.now()) {
  if (tips.backupOff || (tips.snooze || {})[t.id] > now) return 0;
  const b = backups[t.id];
  if (b && b.hash === tripHash(t)) return 0;
  let from = b ? b.at : madeAt(t);
  if (!from) { backups[t.id] = { at: now, hash: '' }; store('tp-backup', backups); return 0; }
  const days = Math.floor((now - from) / 864e5);
  return days >= 7 ? days : 0;
}
function tipHtml(t) {
  if (isIosSafari() && !tips.ios) return `<div class="notice tip">${iosSteps(!!t)}<div class="row">${t ? '<button class="btn small" data-act="exportTrip" data-photos="1">匯出備份</button>' : ''}<button class="btn small" data-act="tipOff" data-tip="ios">知道了，不再顯示</button></div></div>`;
  const d = t && backupDue(t);
  if (!d) return '';
  return `<div class="notice tip"><b>${backups[t.id] && backups[t.id].hash ? `已經 ${d} 天沒有備份` : '這趟旅程還沒有備份過'}</b><p>資料只存在這個瀏覽器裡，匯出一份檔案才不怕遺失。</p><div class="row"><button class="btn small" data-act="exportTrip" data-photos="1">匯出備份</button><button class="btn small" data-act="tipOff" data-tip="snooze">7 天後再提醒</button><button class="link" data-act="tipOff" data-tip="backupOff">不再提醒</button></div></div>`;
}
