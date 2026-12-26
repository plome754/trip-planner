// 第二版：分帳、外語句子、筆記與照片、備份含照片、離線狀態。

/* ---------- 分帳 ---------- */
const personName = (t, id) => (t.people.find(p => p.id === id) || { name: '' }).name;
const usedPerson = (t, id) => t.expenses.some(e => e.payer === id || (e.split || []).includes(id)) || t.settles.some(s => s.from === id || s.to === id);
function balances(t) {
  const bal = Object.fromEntries(t.people.map(p => [p.id, 0])), ok = id => Object.hasOwn(bal, id);
  for (const e of t.expenses) {
    const who = (e.split || []).filter(ok);
    if (!ok(e.payer) || !who.length) continue;
    bal[e.payer] += e.twd;
    who.forEach(id => { bal[id] -= e.twd / who.length; });
  }
  for (const s of t.settles) if (ok(s.from) && ok(s.to)) { bal[s.from] += s.twd; bal[s.to] -= s.twd; }
  return bal;
}
function transfers(t) {
  const list = Object.entries(balances(t)).map(([id, v]) => ({ id, v })), out = [];
  const owe = list.filter(x => x.v < 0).sort((a, b) => a.v - b.v), get = list.filter(x => x.v > 0).sort((a, b) => b.v - a.v);
  let i = 0, j = 0;
  while (i < owe.length && j < get.length) {
    const n = Math.min(-owe[i].v, get[j].v);
    if (n >= 1) out.push({ from: owe[i].id, to: get[j].id, twd: Math.round(n) });
    owe[i].v += n; get[j].v -= n;
    if (owe[i].v > -1e-6) i++;
    if (get[j].v < 1e-6) j++;
  }
  return out;
}
function expenseFields(t, e) {
  const today = nowIn(t.tz).date, x = e || { cur: t.cur, cat: '餐飲', date: today < t.start ? t.start : today > t.end ? t.end : today };
  const curs = [...new Set([t.cur, 'TWD', ...Object.keys(CUR_NAMES)])].map(c => [c, `${CUR_NAMES[c] || c} ${c}`]);
  const last = t.expenses[t.expenses.length - 1], payer = e ? e.payer || '' : last && t.people.some(p => p.id === last.payer) ? last.payer : (t.people[0] || {}).id;
  const split = e ? e.split || [] : t.people.map(p => p.id);
  return `<label>金額<input name="amount" type="number" inputmode="decimal" step="any" min="0.01" required value="${esc(x.amount)}"></label>
    <label>貨幣<select name="cur">${opts(curs, x.cur)}</select></label>
    <label>分類<select name="cat">${opts(EXPENSE_CATS.map(c => [c, c]), x.cat)}</select></label>
    <label>日期<input name="date" type="date" required value="${esc(x.date)}"></label>
    <label class="full">備註<input name="note" value="${esc(x.note)}"></label>
    ${t.people.length > 1 ? `<label class="full">誰先付的<select name="payer">${opts([...(e && !e.payer ? [['', '不列入分帳']] : []), ...t.people.map(p => [p.id, p.name])], payer)}</select></label>
      <fieldset class="full"><legend>平均分給</legend>${t.people.map(p => `<label class="chip"><input type="checkbox" name="split" value="${p.id}"${split.includes(p.id) ? ' checked' : ''}><span>${esc(p.name)}</span></label>`).join('')}</fieldset>` : ''}`;
}
function splitSection(t) {
  if (t.people.length < 2) return '<section><h2>分帳</h2><p class="blank">在「旅程設定」加入兩個以上同行的人，就能分帳。</p></section>';
  const bal = balances(t), tr = transfers(t), skipped = t.expenses.filter(e => !e.payer).length;
  return `<section><h2>分帳</h2>
    ${tr.length ? `<ul class="owe">${tr.map(x => `<li><span><b>${esc(personName(t, x.from))}</b> 要給 <b>${esc(personName(t, x.to))}</b></span><b class="amt">${money(x.twd)}</b><button class="btn small" data-act="settle" data-from="${x.from}" data-to="${x.to}" data-twd="${x.twd}">已付清</button></li>`).join('')}</ul>` : '<p class="blank">目前沒有人欠錢。</p>'}
    <ul class="bal">${t.people.map(p => { const v = Math.round(bal[p.id]); return `<li><span>${esc(p.name)}</span><span>${v > 0 ? `該收 ${money(v)}` : v < 0 ? `該付 ${money(-v)}` : '已結清'}</span></li>`; }).join('')}</ul>
    ${skipped ? `<p class="hint">有 ${skipped} 筆花費還沒選誰付的，沒有列入分帳。點明細可以補上。</p>` : ''}
    ${t.settles.length ? `<h3>還款紀錄</h3><ul class="ledger">${t.settles.map(s => `<li><div><b>${esc(personName(t, s.from))} 給 ${esc(personName(t, s.to))}</b><span>${dateLabel(s.date)}</span></div><div class="amt"><b>${money(s.twd)}</b></div><button class="x" data-act="delSettle" data-id="${s.id}" aria-label="刪除這筆還款">×</button></li>`).join('')}</ul>` : ''}
    <p class="hint">以台幣結算。App 只做紀錄，不會轉帳。</p></section>`;
}
ACT.settle = el => mutate(() => { const t = trip(), d = el.dataset, x = transfers(t).find(x => x.from === d.from && x.to === d.to && x.twd === +d.twd); if (!x) throw new Gone('分帳金額剛剛有變動，請看過新的金額再按一次。'); t.settles.push({ id: uid(), ...x, date: nowIn(t.tz).date }); }, '已記錄還款', true);
ACT.delSettle = drop('settles', '還款紀錄');
ACT.editExpense = el => {
  const t = trip(), e = need(t.expenses, el.dataset.id);
  ui.editing = e.id;
  sheet('編輯花費', `<div class="expense">${expenseFields(t, e)}</div><p class="error" role="alert"></p>`, 'expense', `<button type="button" class="btn danger" data-act="delExpenseSheet" data-id="${e.id}">刪除</button>`);
  beginEdit(e, readExpense);
};
ACT.delExpenseSheet = el => { if (ACT.delExpense(el)) closeSheet(); };
function readExpense(f) {
  const fd = new FormData(f), v = Object.fromEntries(fd), out = { amount: +v.amount, cur: v.cur, cat: v.cat, date: v.date, note: v.note.trim() };
  if (f.elements.payer) { out.payer = v.payer; out.split = fd.getAll('split'); }
  return out;
}
FORM.expense = f => {
  const t = trip(), old = f.closest('dialog') && need(t.expenses, ui.editing), now = readExpense(f), me = (t.people[0] || {}).id || '';
  const v = old ? { ...old, ...mergeEdit(old, now) } : { payer: me, split: me ? [me] : [], ...now };
  if (t.people.length > 1 && v.payer && !v.split.length) return complain('請至少選一個要分攤的人');
  const rate = old && old.cur === v.cur && old.amount ? old.twd / old.amount : twdPer(v.cur);   // 改金額時沿用當時匯率
  if (!rate) return complain('還沒有這個貨幣的匯率，請先在花費頁自訂匯率');
  v.twd = v.amount * rate;
  const ok = mutate(() => { const list = trip().expenses; if (old) Object.assign(need(list, old.id), v); else list.push({ id: uid(), ...v }); }, old ? '已更新花費' : `已記下 ${money(v.twd)}`);
  if (ok && old) closeSheet();
};

/* ---------- 外語句子 ---------- */
const talkLang = t => ui.lang && LANGS[ui.lang] ? ui.lang : LANGS[COUNTRIES[t.country].lang] ? COUNTRIES[t.country].lang : 'en';
VIEWS.talk = t => {
  const lang = talkLang(t), words = LANGS[lang][1], cats = [...new Set(PHRASES.map(p => p[0]))];
  return `<h1>外語句子</h1><p class="hint">點一句就會放大，直接拿給對方看。</p>
    <label class="langpick">語言<select data-change="lang">${opts(Object.entries(LANGS).map(([k, v]) => [k, v[0]]), lang)}</select></label>
    <section><h2>我的句子</h2>${t.phrases.length ? `<ul class="talk">${t.phrases.map(p => `<li><button class="grow" data-act="myPhrase" data-id="${p.id}"><b>${esc(p.zh)}</b><span>${esc(p.local)}</span></button><button class="x" data-act="delPhrase" data-id="${p.id}" aria-label="刪除${esc(p.zh)}">×</button></li>`).join('')}</ul>` : '<p class="blank">可以加入自己的過敏食材、特殊需求等句子。</p>'}
      <form class="inline" data-form="phrase"><input name="zh" required placeholder="中文意思" aria-label="中文意思"><input name="local" required placeholder="外語內容" aria-label="外語內容"><button class="btn">加入</button></form></section>
    ${cats.map((c, n) => fold('talk-' + n, c, `<ul class="talk">${PHRASES.map((p, i) => p[0] === c ? `<li><button class="grow" data-act="phrase" data-i="${i}"><b>${esc(p[1])}</b><span lang="${lang}">${esc(words[i])}</span></button></li>` : '').join('')}</ul>`, n === 0)).join('')}
    <p class="hint">句子由 Claude 翻譯，沒有經過母語人士校對。過敏或就醫等重要情況，請再用其他方式確認對方理解。</p>`;
};
function showPhrase(zh, text, lang) {
  ui.say = { text, lang };
  sheet(zh, `<p class="driver" lang="${lang}">${esc(text)}</p>${'speechSynthesis' in window ? '<button type="button" class="btn wide" data-act="say">念出來</button>' : ''}`);
}
ACT.phrase = el => { const i = +el.dataset.i, lang = talkLang(trip()); showPhrase(PHRASES[i][1], LANGS[lang][1][i], lang); };
ACT.myPhrase = el => { const p = need(trip().phrases, el.dataset.id); showPhrase(p.zh, p.local, p.lang); };
ACT.delPhrase = drop('phrases', '句子');
ACT.say = () => {
  const { text, lang } = ui.say, voices = speechSynthesis.getVoices(), base = lang.split('-')[0], v = voices.find(x => x.lang.replace('_', '-').toLowerCase() === lang.toLowerCase()) || voices.find(x => x.lang.toLowerCase().startsWith(base));
  if (voices.length && !v) return toast(`這台裝置沒有${LANGS[lang][0]}語音，請把畫面拿給對方看`);
  const u = new SpeechSynthesisUtterance(text); u.lang = lang; if (v) u.voice = v; u.rate = .85;
  speechSynthesis.cancel(); speechSynthesis.speak(u);
};
CHANGE.lang = el => { ui.lang = el.value; render(); };
FORM.phrase = f => { const v = Object.fromEntries(new FormData(f)); mutate(() => trip().phrases.push({ id: uid(), zh: v.zh.trim(), local: v.local.trim(), lang: talkLang(trip()) }), '已加入句子'); };

/* ---------- 照片儲存（IndexedDB） ---------- */
let photoDb;
function openPhotos() {
  return photoDb ||= new Promise((ok, no) => {
    const r = indexedDB.open('tp-photos', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('p', { keyPath: 'id' });
    r.onsuccess = () => ok(r.result); r.onerror = () => { photoDb = null; no(r.error); };
  });
}
async function photoTx(mode, fn) {
  const d = await openPhotos();
  return new Promise((ok, no) => { const tx = d.transaction('p', mode), r = fn(tx.objectStore('p')); tx.oncomplete = () => ok(r && r.result); tx.onerror = tx.onabort = () => no(tx.error); });
}
const putPhotos = list => photoTx('readwrite', s => { list.forEach(p => s.put({ id: p.id, blob: p.blob, at: Date.now() })); });
const getPhoto = id => photoTx('readonly', s => s.get(id));
const photoUrls = {};
async function hydratePhotos() {
  for (const img of document.querySelectorAll('img[data-photo]:not([src])')) {
    const id = img.dataset.photo;
    try {
      if (!photoUrls[id]) { const p = await getPhoto(id); if (p) photoUrls[id] = URL.createObjectURL(p.blob); }
    } catch { /* 下面會顯示找不到 */ }
    if (photoUrls[id]) img.src = photoUrls[id]; else img.replaceWith(Object.assign(document.createElement('span'), { className: 'mute', textContent: '照片讀不到' }));
  }
}
// 縮到 1600px 再存；重新編碼也會移除照片內的拍攝位置
async function shrink(file) {
  const url = URL.createObjectURL(file), img = new Image();
  try {
    img.src = url; await img.decode();
    const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', .82));
    if (!blob) throw new Error('encode');
    return blob;
  } finally { URL.revokeObjectURL(url); }
}
// 清掉沒有任何筆記使用、而且超過一天的照片（留一天是為了復原）
async function cleanPhotos() {
  const used = new Set(db.trips.flatMap(t => (t.notes || []).flatMap(n => n.photos)));
  const all = await photoTx('readonly', s => s.getAll());
  if (dbBroken) return;   // 主資料讀不出來時，不能把照片當成沒人用
  const old = all.filter(p => !used.has(p.id) && p.at < Date.now() - 864e5);
  if (old.length) await photoTx('readwrite', s => { old.forEach(p => s.delete(p.id)); });
}

/* ---------- 筆記 ---------- */
VIEWS.notes = t => {
  const dates = [...new Set(t.notes.map(n => n.date))].sort();
  return `<div class="head"><h1>旅行筆記</h1><button class="btn main" data-act="addNote">寫筆記</button></div>
    ${dates.length ? dates.map(d => { const k = diffDays(t.start, d); return `<section><h2>${k >= 0 && k < dayCount(t) ? `第 ${k + 1} 天 ` : ''}<small>${dateLabel(d)}</small></h2>${t.notes.filter(n => n.date === d).map(n => `<article class="note">${n.text ? `<p>${esc(n.text)}</p>` : ''}${n.photos.length ? `<div class="photos">${n.photos.map((p, i) => `<button data-act="photo" data-id="${p}" aria-label="放大第 ${i + 1} 張照片"><img data-photo="${p}" alt=""></button>`).join('')}</div>` : ''}<button class="btn small" data-act="editNote" data-id="${n.id}">編輯</button></article>`).join('')}</section>`; }).join('') : '<p class="blank">還沒有筆記。每天記幾句話、放幾張照片，旅行後就能照日期回顧。</p>'}
    <p class="hint">照片會縮小後存在這台裝置，不會上傳，也不會影響相簿裡的原檔。備份時請選「匯出，含照片」。</p>`;
};
let notePhotos = [];
const thumbs = () => notePhotos.map((p, i) => `<div>${p.blob ? `<img src="${p.url}" alt="">` : `<img data-photo="${p.id}" alt="">`}<button type="button" class="x" data-act="dropPhoto" data-i="${i}" aria-label="移除第 ${i + 1} 張照片">×</button></div>`).join('');
function noteSheet(n) {
  const t = trip(), today = nowIn(t.tz).date;
  ui.editing = n ? n.id : null; notePhotos = n ? n.photos.map(id => ({ id })) : [];
  sheet(n ? '編輯筆記' : '寫筆記', `<label>日期<input name="date" type="date" required value="${n ? n.date : today < t.start ? t.start : today > t.end ? t.end : today}"></label>
    <label>今天的事<textarea name="text" rows="6">${esc(n && n.text)}</textarea></label>
    <label>加入照片<input type="file" accept="image/*" multiple data-change="photos"></label><div class="photos edit" id="thumbs">${thumbs()}</div><p class="error" role="alert"></p>`, 'note', n ? `<button type="button" class="btn danger" data-act="delNote" data-id="${n.id}">刪除</button>` : '');
  hydratePhotos();
  beginEdit(n, readNote);
}
function readNote(f) { const v = Object.fromEntries(new FormData(f)); return { date: v.date, text: v.text.trim(), photos: notePhotos.map(p => p.id) }; }
ACT.addNote = () => noteSheet(); ACT.editNote = el => noteSheet(need(trip().notes, el.dataset.id));
ACT.delNote = el => { if (drop('notes', '筆記')(el)) closeSheet(); };
ACT.dropPhoto = el => { notePhotos.splice(+el.dataset.i, 1); $('#thumbs').innerHTML = thumbs(); hydratePhotos(); };
ACT.photo = el => { sheet('照片', `<img class="full-photo" data-photo="${esc(el.dataset.id)}" alt="旅行照片">`); hydratePhotos(); };
let shrinking = 0, saveAfter = null;   // saveAfter：照片還在處理時就按了儲存的表單
CHANGE.photos = async el => {
  const files = [...el.files], err = $('#sheet .error'), mine = notePhotos; el.value = ''; let bad = 0;
  shrinking++; err.textContent = '照片處理中…';
  for (const f of files) {
    try { const blob = await shrink(f); mine.push({ id: uid(), blob, url: URL.createObjectURL(blob) }); } catch { bad++; }
  }
  shrinking--;
  if (mine !== notePhotos || !err.isConnected) return;
  err.textContent = bad ? `有 ${bad} 張照片的格式無法讀取，請改用 JPG 或 PNG。` : '';
  $('#thumbs').innerHTML = thumbs(); hydratePhotos();
  const f = saveAfter;
  if (shrinking || !f) return;
  saveAfter = null;
  if (f.isConnected && !bad && !$('#ask').open) f.requestSubmit();
};
FORM.note = async f => {
  const now = readNote(f), tid = trip().id, id = ui.editing, err = $('.error', f), list = notePhotos;
  if (shrinking) { saveAfter = f; return void (err.textContent = '照片處理中，完成後會自動儲存…'); }
  if (!now.text && !list.length) return void (err.textContent = '請寫點內容或加入照片。');
  const fresh = list.filter(p => p.blob);
  try { if (fresh.length) { await putPhotos(fresh); askPersist(); } }
  catch { return void (err.textContent = '照片儲存失敗，可能是裝置空間不足。'); }
  fresh.forEach(p => { photoUrls[p.id] = p.url; });
  if (!f.isConnected || !$('#sheet').open) return;   // 儲存途中自己關掉視窗
  const ok = mutate(() => {
    const t = need(db.trips, tid), n = id ? need(t.notes, id) : null;
    if (n) Object.assign(n, mergeEdit(n, now)); else t.notes.push({ id: uid(), ...now });
  }, '已儲存筆記');
  if (ok) closeSheet();
};

/* ---------- 備份 ---------- */
const toDataUrl = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(blob); });
ACT.exportTrip = async el => {
  const t = trip(), out = { app: 'trip-planner', v: 3, trip: t }, withPhotos = el.dataset.photos === '1', hasPhotos = t.notes.some(n => n.photos.length);
  let lost = 0;
  if (withPhotos) {
    out.photos = {};
    for (const id of t.notes.flatMap(n => n.photos)) { try { out.photos[id] = await toDataUrl((await getPhoto(id)).blob); } catch { lost++; } }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(out)], { type: 'application/json' }));
  a.download = `${t.name.replace(/[\\/:*?"<>|]/g, '_')}_${t.start}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  if (withPhotos || !hasPhotos) { markBackup(t); if (ui.tab === 'today') softRender(); }
  toast(lost ? `已匯出，但有 ${lost} 張照片讀不到` : hasPhotos && !withPhotos ? '已匯出，但不含照片，不算完整備份' : '已匯出，檔案含訂位代號與醫療資料，請小心保管');
};
async function importText(text) {
  let t, list = [], missing = 0;
  try {
    const j = JSON.parse(text), src = j.photos && typeof j.photos === 'object' ? j.photos : {};
    t = cleanTrip(j.trip || j);
    if (db.trips.some(x => x.id === t.id)) { t.id = uid(); t.name += '（匯入）'; }
    for (const n of t.notes) {
      const ids = [];
      for (const id of n.photos) {
        const d = Object.hasOwn(src, id) && src[id];
        if (typeof d !== 'string' || !/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(d)) { missing++; continue; }
        const p = { id: uid(), blob: await (await fetch(d)).blob() }; list.push(p); ids.push(p.id);
      }
      n.photos = ids;
    }
  } catch { return toast('匯入失敗：這不是有效的旅程備份檔'); }
  try { if (list.length) await putPhotos(list); } catch { return toast('匯入失敗：裝置空間不足，照片存不進去'); }
  askPersist();
  const ok = mutate(() => { db.trips.push(t); setCur(t.id); resyncTrip(t); }, missing ? `已匯入旅程，但備份檔沒有包含 ${missing} 張照片` : '已匯入旅程');
  if (!ok) return;
  if ($('#sheet').open) closeSheet();
  if (!missing) markBackup(trip());
}

/* ---------- 更多選單與離線 ---------- */
let offlineReady = false;
ACT.more = () => sheet('更多', `<div class="stack">${[['prep', '出發前準備'], ['talk', '外語句子'], ['notes', '旅行筆記']].map(([k, l]) => `<button type="button" class="btn morebtn" data-act="goTab" data-tab="${k}">${icon(k)}<span>${l}</span></button>`).join('')}</div>
  <button type="button" class="btn wide" data-act="about">關於這個 App</button><p class="hint">${offlineReady ? '離線使用已準備好。沒有網路時仍可看行程、訂位、筆記和句子，也能記帳。' : '離線使用還沒準備好，請連上網路並重新開啟一次。'}</p>`);
const SOURCES = [
  ['Transitous', 'https://transitous.org/sources/', '大眾運輸班次、用店名找位置'], ['OpenStreetMap', 'https://www.openstreetmap.org/copyright', '地圖、地點搜尋（Nominatim）和道路資料，© OpenStreetMap 貢獻者，採 ODbL 授權'],
  ['routing.openstreetmap.de', 'https://routing.openstreetmap.de/about.html', '步行、單車和開車路線'], ['Open-Meteo', 'https://open-meteo.com/', '天氣，採 CC BY 4.0 授權'],
  ['ExchangeRate-API', 'https://www.exchangerate-api.com', '匯率'], ['Leaflet', 'https://leafletjs.com/', '地圖顯示程式'],
];
const outside = (url, text) => `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(text)}</a>`;
function contactHtml(v) {
  v = String(v || '').trim();
  if (!v) return '<span class="late">還沒填寫（公開網站前要填）</span>';
  if (/^[^\s@/:]+@[^\s@/:]+\.[^\s@/:]+$/.test(v)) return `<a href="mailto:${esc(v)}">${esc(v)}</a>`;
  return /^https?:/i.test(v) && cleanUrl(v) ? outside(cleanUrl(v), v) : esc(v);
}
ACT.about = () => sheet('關於旅程表', `<p>安排出國行程的免費工具，非商業用途。</p>
  <div><h3>聯絡方式</h3><p>${contactHtml(SITE.contact)}</p></div>
  <div><h3>你的資料</h3><p>行程、訂位、花費和照片只存在這台裝置的瀏覽器，沒有加密，也不會上傳。搜尋的文字、地點座標和日期會傳給下面的服務，用來查位置、路線、班次和天氣。打開 Google 地圖或匯入「我的地圖」時，會連到 Google。</p></div>
  <div><h3>資料來源</h3><ul class="sources">${SOURCES.map(([n, u, w]) => `<li><b>${outside(u, n)}</b><span>${w}</span></li>`).join('')}</ul></div>
  <div><h3>授權</h3><p>程式碼以 ${outside('LICENSE.txt', 'MIT 授權')} 開放。${SITE.source && cleanUrl(SITE.source) ? outside(cleanUrl(SITE.source), '查看原始碼') : ''}</p></div>
  <p class="hint">班次、路線、天氣和緊急電話可能有誤或過時，出發前請再確認。</p>`);
ACT.goTab = el => { closeSheet(); ACT.tab(el); };
addEventListener('online', () => { rateFail = false; failedLegs.clear(); Object.keys(wxFail).forEach(k => delete wxFail[k]); softRender(); });
addEventListener('offline', softRender);
if ('serviceWorker' in navigator) {
  if (navigator.serviceWorker.controller) navigator.serviceWorker.addEventListener('controllerchange', () => toast('App 有新版本，重新整理或重新開啟後生效'));
  navigator.serviceWorker.register('sw.js').catch(() => {});
  navigator.serviceWorker.ready.then(() => { offlineReady = true; });
}
cleanPhotos().catch(() => {});
if (history.state && history.state.tp && VIEWS[history.state.tab]) ui.tab = history.state.tab;   // 重新整理後留在同一個分頁
render();
