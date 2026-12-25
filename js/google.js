// 和 Google 地圖互通：匯入儲存的地點、逐段查每天的路線、匯出整趟給「我的地圖」。
// 檔案都在瀏覽器裡解析，不上傳。檔案內容一律當成不可信的資料。

/* ---------- 讀檔 ---------- */
const G_MAX = 30 * 1048576, G_ROWS = 600;
class FileError extends Error {}
async function inflate(bytes, max) {
  if (!('DecompressionStream' in window)) throw new FileError('這個瀏覽器不能解壓縮，請先解壓縮，或改用新版瀏覽器。');
  const rd = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(), parts = [];
  for (let size = 0; ;) {
    const { done, value } = await rd.read();
    if (done) return new Uint8Array(await new Blob(parts).arrayBuffer());
    if ((size += value.length) > max) { rd.cancel().catch(() => {}); throw new FileError('檔案解壓縮後太大。'); }
    parts.push(value);
  }
}
async function unzip(buf, want) {
  const v = new DataView(buf), u = new Uint8Array(buf), out = [];
  let e = buf.byteLength - 22, left = G_MAX;
  while (e >= 0 && e > buf.byteLength - 66000 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0 || v.getUint32(e, true) !== 0x06054b50) throw new FileError('這個壓縮檔打不開，可能已損壞。');
  let at = v.getUint32(e + 16, true);
  for (let n = v.getUint16(e + 10, true); n-- && v.getUint32(at, true) === 0x02014b50;) {
    const how = v.getUint16(at + 10, true), size = v.getUint32(at + 20, true), nl = v.getUint16(at + 28, true), pos = v.getUint32(at + 42, true);
    const name = new TextDecoder().decode(u.subarray(at + 46, at + 46 + nl));
    at += 46 + nl + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
    if (!want(name) || (how !== 0 && how !== 8)) continue;
    const from = pos + 30 + v.getUint16(pos + 26, true) + v.getUint16(pos + 28, true), raw = u.subarray(from, from + size);
    const data = how ? await inflate(raw, left) : raw;
    if ((left -= data.length) < 0) throw new FileError('檔案解壓縮後太大。');
    out.push({ name, data });
  }
  return out;
}
function decodeText(u8) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(u8); } catch { return new TextDecoder('big5').decode(u8); }
}
const plain = (s, max) => String(s ?? '').replace(/[\u0000-\u0008\u000B-\u001F\u200B\uFEFF]/g, '').trim().slice(0, max);
const fromHtml = s => /[<&]/.test(s) ? new DOMParser().parseFromString(s.replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, '').replace(/<br\s*\/?>/gi, '\n'), 'text/html').body.textContent : s;
function spot(o) {
  const lat = o.lat === '' || o.lat == null ? NaN : +o.lat, lon = o.lon === '' || o.lon == null ? NaN : +o.lon, ok = Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);
  return { name: plain(o.name, 200).replace(/^(?:第\d+天-\d+ |住宿：)/, ''), note: plain(o.note, 1000), address: plain(o.address, 300), url: cleanUrl(o.url), lat: ok ? lat : null, lon: ok ? lon : null };
}

/* ---------- 各種格式 ---------- */
function readKml(text) {
  if (/<!(?:DOCTYPE|ENTITY)/i.test(text)) throw new FileError('這個 KML 檔含有不支援的內容。');
  const doc = new DOMParser().parseFromString(text, 'application/xml'), all = (el, tag) => [...el.getElementsByTagNameNS('*', tag)], get = (el, tag) => { const x = [...el.children].find(c => c.localName === tag); return x ? x.textContent : ''; };
  if (all(doc, 'parsererror').length) throw new FileError('這個 KML 檔的格式不正確。');
  const marks = all(doc, 'Placemark'), out = [];
  if (!marks.length && all(doc, 'NetworkLink').length) throw new FileError('這個檔案只有連結、沒有地點。在「我的地圖」匯出時，請不要勾選「透過網路連結持續更新」。');
  let shapes = 0;
  for (const m of marks) {
    const p = all(m, 'Point')[0], c = p && all(p, 'coordinates')[0], [lon, lat] = c ? c.textContent.trim().split(',') : [];
    if (!p && (all(m, 'LineString').length || all(m, 'Polygon').length)) { shapes++; continue; }
    out.push(spot({ name: get(m, 'name'), note: fromHtml(get(m, 'description')), address: get(m, 'address'), lat, lon }));
  }
  return { list: out, shapes };
}
function readGeo(text) {
  let j; try { j = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { throw new FileError('這個 JSON 檔的格式不正確。'); }
  const fs = j && j.type === 'FeatureCollection' && Array.isArray(j.features) ? j.features : j && j.type === 'Feature' ? [j] : null;
  if (!fs) throw new FileError('這個 JSON 檔不是地點資料（GeoJSON）。如果是旅程備份，請用「匯入備份檔」。');
  let shapes = 0; const out = [];
  for (const f of fs) {
    if (!f || typeof f !== 'object') continue;
    const p = f.properties || {}, l = p.location || p.Location || {}, g = f.geometry;
    if (g && g.type !== 'Point') { shapes++; continue; }
    const [lon, lat] = g && Array.isArray(g.coordinates) ? g.coordinates : [];
    out.push(spot({ name: l.name || l['Business Name'] || p.name || p.Name || p.Title || p.title || l.address || l.Address, note: p.Comment || p.note || p.description || '', address: l.address || l.Address || p.address, url: p.google_maps_url || p['Google Maps URL'] || p.url, lat, lon }));
  }
  return { list: out, shapes };
}
function csvRows(text) {
  text = text.replace(/^\uFEFF/, '');
  const head = text.split(/\r?\n/, 12).join('\n'), sep = [',', '\t', ';'].sort((a, b) => head.split(b).length - head.split(a).length)[0], rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
    else if (c === '"' && cell === '') q = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell.replace(/\r$/, '')); rows.push(row); }
  return rows;
}
const COLS = { name: /^(?:標題|名稱|地點|地點名稱|店名|景點|title|name|place)$/i, note: /^(?:附註|備註|註解|說明|描述|筆記|note|notes|description|memo)$/i, comment: /^(?:留言|評論|comment|comments)$/i, url: /^(?:網址|連結|url|link|google maps url)$/i, lat: /^(?:緯度|lat|latitude|y)$/i, lon: /^(?:經度|lon|lng|long|longitude|x)$/i, address: /^(?:地址|address)$/i, wkt: /^wkt$/i };
function readCsv(text) {
  const rows = csvRows(text), h = rows.slice(0, 12).findIndex(r => r.some(c => COLS.name.test(c.trim())));
  if (h < 0) throw new FileError('看不懂這個 CSV 的欄位。第一列要有「名稱」，其他可以有備註、網址、地址、緯度、經度。');
  const col = {}; rows[h].forEach((c, i) => { for (const k in COLS) if (col[k] === undefined && COLS[k].test(c.trim())) col[k] = i; });
  let shapes = 0; const out = [];
  for (const r of rows.slice(h + 1)) {
    const g = k => col[k] === undefined ? '' : (r[col[k]] || '').trim();
    if (!r.some(c => c.trim())) continue;
    const w = /^POINT\s*Z?\s*\(\s*(-?[\d.]+)\s+(-?[\d.]+)/i.exec(g('wkt'));
    if (g('wkt') && !w) { shapes++; continue; }
    const u = g('url') ? readMapUrl(g('url')) : {};
    out.push(spot({ name: g('name') || u.name, note: [g('note'), g('comment')].filter(Boolean).join('\n'), address: g('address'), url: g('url'), lat: w ? w[2] : g('lat') || u.lat, lon: w ? w[1] : g('lon') || u.lon }));
  }
  return { list: out.filter(x => x.name || x.url), shapes };
}
const isMapUrl = u => { try { const { hostname: h, pathname: p } = new URL(u); return h === 'maps.app.goo.gl' || (h === 'goo.gl' && p.startsWith('/maps')) || (/(^|\.)google\.[a-z]{2,3}(\.[a-z]{2})?$/.test(h) && (h.startsWith('maps.') || p.startsWith('/maps'))); } catch { return false; } };
function readMapUrl(raw) {
  const url = cleanUrl(raw);
  if (!url) return {};
  const u = new URL(url), place = url.includes('/place/'), c = place || /!3d-?\d/.test(url) ? parseCoords(url) : null, q = u.searchParams.get('query') || u.searchParams.get('q') || u.searchParams.get('destination') || '', at = c || parseCoords(q);
  let name = c ? c.name : '';
  if (!name && place) try { name = decodeURIComponent((/\/place\/([^/@?]+)/.exec(url) || [])[1] || '').replace(/\+/g, ' '); } catch { /* 名稱解不開就留白 */ }
  if (/^\s*-?\d+(?:\.\d+)?\s*[,，]/.test(name)) name = '';
  return { url, name: name || (at ? '' : q), lat: at ? at.lat : null, lon: at ? at.lon : null };
}
// 每段：名稱（可以沒有）加上網址；完全沒有網址時，每一行當成一個名稱
function readLinks(text) {
  const out = []; let buf = [];
  const flush = () => { buf.forEach(name => out.push(spot({ name }))); buf = []; };
  for (const line of text.slice(0, 200000).split(/\r?\n/).map(l => l.trim())) {
    const urls = line.match(/https?:\/\/\S+/g);
    if (!urls) { if (line) buf.push(line); else if (buf.length) flush(); continue; }
    const words = line.replace(/https?:\/\/\S+/g, ' ').trim(); if (words) buf.push(words);
    urls.forEach((u, i) => { const m = readMapUrl(u); out.push(spot({ ...m, url: m.url || u, name: i ? m.name : m.name || buf[0], note: i ? '' : buf.slice(1).join('\n') })); });
    buf = [];
  }
  flush();
  return { list: out, shapes: 0 };
}
// 整頁貼上：網頁連結裡有座標就直接用，其他用「店名的下一行是評分」來認
const RATED = /^[1-5][.,]\d\s*(?:[★☆⭐\s]*)(?:$|[(（]\s*[\d.,\s]+[KkMm萬千]?\s*[)）])/;
function readPage(text, html) {
  const out = [], seen = new Set(), add = x => { const k = sameName(x.name); if (k && !seen.has(k)) { seen.add(k); out.push(spot(x)); } };
  if (html) for (const a of new DOMParser().parseFromString(html, 'text/html').querySelectorAll('a[href]')) {
    const u = a.getAttribute('href');
    if (!isMapUrl(u) || !u.includes('/maps/place/')) continue;
    const m = readMapUrl(u); add({ ...m, name: a.getAttribute('aria-label') || m.name || a.textContent });
  }
  const lines = text.slice(0, 400000).split(/\r?\n/).map(l => plain(l.replace(/[\uE000-\uF8FF]/g, ''), 200)).filter(Boolean);
  lines.forEach((l, i) => { if (i && RATED.test(l) && !RATED.test(lines[i - 1])) add({ name: lines[i - 1] }); });
  if (!out.length) return null;
  const total = lines.map(l => /^(?:.*[·・]\s*)?(\d{1,4})\s*(?:個地點|places?)$/i.exec(l)).find(Boolean);
  return { list: out, shapes: 0, total: total ? +total[1] : 0 };
}
const readPasted = (text, html) => readPage(text, html) || readLinks(text);
async function readGoogleFile(file) {
  if (file.size > 100 * 1048576) throw new FileError('檔案太大（上限 100 MB）。用 Google 匯出時，請只勾選「已儲存」。');
  const buf = await file.arrayBuffer(), u8 = new Uint8Array(buf), all = { list: [], shapes: 0 };
  const one = (name, data) => {
    const text = decodeText(data), r = /\.kml$/i.test(name) ? readKml(text) : /\.csv$/i.test(name) ? readCsv(text) : readGeo(text);
    all.shapes += r.shapes; return r.list;
  };
  if (u8[0] === 0x50 && u8[1] === 0x4B) {
    let files;
    try { files = await unzip(buf, n => /\.(kml|csv|json|geojson)$/i.test(n) && !/review|評論|label|標籤/i.test(n)); } catch (e) { throw e instanceof FileError ? e : new FileError('這個壓縮檔打不開，可能已損壞。'); }
    let err = null;
    for (const f of files) {
      try { const l = one(f.name, f.data); all.list.push(...(/\.csv$/i.test(f.name) ? l.filter(x => x.lat !== null || isMapUrl(x.url)) : l)); } catch (e) { if (!(e instanceof FileError)) throw e; err = e; }
    }
    if (!all.list.length) throw err || new FileError('壓縮檔裡找不到地點。');
  } else {
    if (u8.length > G_MAX) throw new FileError('檔案太大。');
    if (!/\.(kml|csv|json|geojson)$/i.test(file.name)) throw new FileError('只支援 KML、KMZ、GeoJSON、CSV 和 Google 匯出的 ZIP。');
    all.list = one(file.name, u8);
  }
  return all;
}

/* ---------- 預覽與匯入 ---------- */
const sameName = s => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
function markImport(t, list) {
  const seen = t.places.map(p => ({ p, n: sameName(p.name) }));
  return list.map(x => {
    const n = sameName(x.name), hit = seen.find(({ p, n: m }) => { const km = hasLoc(p) && hasLoc(x) ? kmBetween(p, x) : null; return (n && n === m && (km === null || km < 2)) || (km !== null && km < 0.03) || (x.url && x.url === p.url); });
    seen.push({ p: x, n });
    const far = hasLoc(t) && hasLoc(x) ? kmBetween(t, x) : 0;
    return { ...x, dup: hit ? hit.p.name || '同一個連結' : '', far: far > 300 ? Math.round(far) : 0 };
  });
}
function gImportSheet() {
  sheet('從 Google 匯入地點', `<label>貼在這裡<textarea name="text" rows="4" placeholder="我的地圖網址，或一行一個店名"></textarea></label><p class="error" role="alert"></p>
    <ul class="ways"><li><b>我的地圖</b>：貼上那張地圖的網址</li><li><b>Google 地圖的清單</b>：整頁全選、複製，再貼上</li><li><b>都沒有</b>：直接打店名，一行一個</li></ul>
    <p class="hint">缺位置的店名會傳給 <a href="https://transitous.org/sources/" target="_blank" rel="noopener">Transitous</a> 查詢。</p>`, 'glinks', '<button type="button" class="btn" data-act="gFile">選檔案</button>');
  $('#sheet footer .main').textContent = '匯入';
}
ACT.gImport = gImportSheet;
// 「我的地圖」：開了連結共用的地圖，Google 允許直接用網址讀取 KML
function myMapId(s) {
  const m = /https?:\/\/(?:www\.)?google\.[a-z.]{2,6}\/maps\/d\/[^\s]*?[?&]mid=([\w.-]{10,120})/i.exec(s);
  return m ? m[1] : '';
}
const kmlUrl = mid => 'https://www.google.com/maps/d/kml?' + new URLSearchParams({ mid, forcekml: 1 });
async function readMyMap(mid) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 30000);
  try {
    const r = await fetch(kmlUrl(mid), { credentials: 'omit', signal: ctl.signal }), text = r.ok ? await r.text() : '';
    if (!/<kml[\s>]/i.test(text.slice(0, 500))) throw new Error('private');
    if (text.length > G_MAX) throw new FileError('這張地圖太大。');
    return readKml(text);
  } finally { clearTimeout(timer); }
}
async function takeMyMap(mid) {
  const tid = trip().id, here = () => $('#sheet').open && $('#sheet form[data-form=glinks]'), err = here() && $('#sheet .error');
  if (!navigator.onLine) return complain('目前離線，連上網路後再試。');
  if (err) err.textContent = '正在讀取你的地圖…';
  try {
    const r = await readMyMap(mid);
    if (!here() || !err.isConnected) return;
    if (trip().id !== tid) return complain('旅程已經切換，請重新匯入。');
    if (!r.list.length) return complain('這張地圖裡沒有地點。');
    gPreview(r);
  } catch (e) {
    if (!here() || !err.isConnected) return;
    err.innerHTML = e instanceof FileError ? esc(e.message) : `讀不到這張地圖，它可能還沒開放連結共用。二選一：<br>1. 在我的地圖按「共用」，打開「知道連結的使用者都能查看」，再按一次匯入。<br>2. 不想共用：<a href="${esc(kmlUrl(mid))}" target="_blank" rel="noopener">下載地圖檔案</a>，再按左下的「選檔案」。`;
  }
}
function takePaste(text, html) {
  const mid = myMapId(text);
  if (mid) return void takeMyMap(mid);
  if (!text.trim()) return complain('請先貼上內容，或打店名。');
  const r = readPasted(text, html);
  if (!r.list.length) return complain('貼上的內容裡沒有地點。');
  if (r.list.every(x => !x.name && !hasLoc(x))) return complain('App 打不開這種短網址。請先點開它，把整頁全選、複製，再貼過來。');
  gPreview(r);
}
document.addEventListener('paste', e => {
  if (!e.target.closest || !e.target.closest('#sheet form[data-form=glinks]')) return;
  const d = e.clipboardData, text = d.getData('text/plain'), html = d.getData('text/html');
  if (myMapId(text)) return void setTimeout(() => run(() => takePaste(text, '')));   // 網址留在格子裡，失敗時可以直接再按一次
  if (!readPage(text, html)) return;   // 連結或店名：留在格子裡讓使用者繼續打
  e.preventDefault(); run(() => takePaste(text, html));
});
ACT.gFile = () => {
  const f = document.createElement('input'), tid = trip().id; f.type = 'file'; f.accept = '.kml,.kmz,.geojson,.json,.csv,.zip';
  f.onchange = async () => {
    if (!f.files[0]) return;
    try { const r = await readGoogleFile(f.files[0]); if (trip() && trip().id === tid) gPreview(r); else toast('旅程已經切換，請重新匯入'); } catch (e) { if (!(e instanceof FileError)) console.error(e); complain(e instanceof FileError ? e.message : '這個檔案讀不出來。'); }
  };
  f.click();
};
FORM.glinks = f => {
  takePaste(f.elements.text.value, '');
};
function gPreview(r) {
  const t = trip(), all = markImport(t, r.list.map((x, i) => ({ ...x, name: x.name || `未命名地點 ${i + 1}` })));
  if (!all.length) return complain('檔案裡沒有地點。');
  const list = all.slice(0, G_ROWS), wait = list.filter(x => !hasLoc(x)).length;
  ui.gimp = { trip: t.id, list };
  sheet('選擇要匯入的地點', `<p>找到 ${all.length} 個地點${all.length > G_ROWS ? `，一次最多列出 ${G_ROWS} 個` : ''}。${wait ? `其中 ${wait} 個待定位。` : ''}${r.shapes ? `路線和區域（${r.shapes} 個）不會匯入。` : ''}${r.total > all.length ? `<span class="late">這份清單有 ${r.total} 個地點，請把清單捲到最底再複製一次。沒有評分的地點認不出來，要自己打店名。</span>` : ''}</p><p class="hint" id="locmsg" role="status"></p>
    <div class="row"><button type="button" class="btn small" data-act="gAll" data-on="1">全選</button><button type="button" class="btn small" data-act="gAll">全不選</button></div>
    <ul class="picklist">${list.map((x, i) => `<li><label><input type="checkbox" name="pick" value="${i}"${x.dup || x.far ? '' : ' checked'}><span><b>${esc(x.name)}</b>${x.address || x.note ? `<small>${esc((x.address || x.note).slice(0, 80))}</small>` : ''}${hasLoc(x) ? '' : `<small class="late" data-wait="${i}">待定位</small>`}${x.dup ? `<small class="late">可能重複：${esc(x.dup)}</small>` : ''}${x.far ? `<small class="late">離${esc(t.city || '目的地')}約 ${x.far.toLocaleString('zh-TW')} 公里</small>` : ''}</span></label></li>`).join('')}</ul><p class="error" role="alert"></p>`, 'gimport');
  $('#sheet footer .main').textContent = '加入想去清單';
  previewLocate(ui.gimp);
}
ACT.gAll = el => document.querySelectorAll('#sheet [name=pick]').forEach(c => { c.checked = !!el.dataset.on; });
FORM.gimport = f => {
  const g = ui.gimp, on = [...f.querySelectorAll('[name=pick]:checked')].map(c => g.list[+c.value]);
  if (!on.length) return complain('請至少勾選一個地點。');
  if (g.trip !== trip().id) return complain('旅程已經切換，請重新匯入。');
  const wait = on.filter(x => !hasLoc(x)).length, ids = on.map(() => uid()), later = ids.filter((id, i) => !hasLoc(on[i]) && !on[i].tried);
  if (mutate(() => trip().places.push(...on.map((x, i) => ({ id: ids[i], name: x.name, address: x.address, note: x.note, url: x.url, lat: x.lat, lon: x.lon, day: null, stay: 60, fixed: '', lead: 0, mode: 'auto', out: null, want: 'want', closed: [], slot: '' }))), `已加入 ${on.length} 個地點${wait ? `，${wait} 個待定位` : ''}`, true)) { ui.gimp = null; ui.fold.wish = true; closeSheet(); render(); if (later.length) fixLater(later); }
};

/* ---------- 逐一補位置（每次由使用者按搜尋，不自動大量查詢） ---------- */
const waiting = t => t.places.filter(p => !p.bookingId && !hasLoc(p));
const fixByHand = () => { ui.fix = { ids: waiting(trip()).map(p => p.id), i: -1 }; ACT.fixNext(); };
ACT.fixNext = () => {
  const x = ui.fix; let p;
  while (++x.i < x.ids.length && !((p = byId(trip().places, x.ids[x.i])) && !hasLoc(p)));
  if (x.i >= x.ids.length) { ui.fix = null; closeSheet(); const n = waiting(trip()).length; return toast(n ? `還有 ${n} 個地點待定位` : '位置都補好了'); }
  placeSheet(p);
  $('#sheet .sbody').insertAdjacentHTML('afterbegin', `<div class="row"><b>補位置 ${x.i + 1}／${x.ids.length}</b><button type="button" class="btn small" data-act="fixNext">先跳過</button></div>`);
};
const savePlace = FORM.place;
FORM.place = f => {
  const id = ui.editing, had = $('#sheet').open;
  savePlace(f);
  if (had && !$('#sheet').open && ui.fix && ui.fix.ids[ui.fix.i] === id) ACT.fixNext();
};
const gLook = (p, t) => isMapUrl(p.url) ? p.url : 'https://www.google.com/maps/search/?' + new URLSearchParams({ api: 1, query: `${p.name} ${t.city}`.trim() });
const openPlace = placeSheet;
placeSheet = p => {
  openPlace(p);
  if (!p.id || p.bookingId) return;
  const box = $('#sheet .loc'), link = `<a class="btn small" target="_blank" rel="noopener noreferrer" href="${esc(gLook(p, trip()))}">在 Google 地圖看</a>`;
  $('#sheet .sbody').insertAdjacentHTML('afterbegin', `<div class="row acts"><button type="button" class="btn small" data-act="move" data-id="${p.id}">移到別天</button><button type="button" class="btn small" data-act="ticket" data-id="${p.id}">${ticketLabel(trip(), p)}</button>${hasLoc(p) ? link : ''}</div>`);
  if (hasLoc(p)) return;
  $('[data-search=place]').value = p.name;
  box.insertAdjacentHTML('beforebegin', `<div class="notice"><b>這個地點待定位</b><p>先按「搜尋」。找不到的話，按「在 Google 地圖看」，等地點打開後，把瀏覽器上方的完整網址貼到搜尋欄。</p><div class="row">${link}</div></div>`);
};

/* ---------- 這天怎麼走：在 App 裡逐段選好，再打開對應的 Google 地圖 ---------- */
// Google 地圖的大眾運輸不支援中途點，多站路線一改成大眾運輸就會失敗，所以大眾運輸一律一段一段開。
// 連續幾段都是步行、單車或開車時才合成一條。手機瀏覽器最多 3 個中途點，其他最多 9 個。
const viaMax = () => matchMedia('(pointer: coarse)').matches ? 3 : 9;
const gModeOf = m => ({ walk: 'walking', bike: 'bicycling', drive: 'driving', taxi: 'driving' })[m] || 'transit';
function dayLegs(t, day) {
  const s = schedule(t, day, routes), legs = [], miss = [], r0 = s.rows[0];
  let from = r0 && r0.leg ? { ...r0.leg.from, name: s.landed ? (s.landed.loc || {}).name || '抵達地點' : s.first ? s.first.title : '出發點' } : null;
  s.rows.forEach((r, i) => {
    const p = r.stop;
    if (!hasLoc(p)) { miss.push(p.name); return; }
    if (from) legs.push({ from, to: p, id: p.id, leg: r.leg || makeLeg(from, p, p.mode, routes, p.known), leave: r.leg ? r.leave : i ? s.rows[i - 1].depart : r.leave });
    from = p.out && hasLoc(p.out) ? { lat: p.out.lat, lon: p.out.lon, name: p.out.name || p.name } : p;
    if (from !== p) from.cut = true;
  });
  if (s.back) legs.push({ from, to: { ...s.back.hotel.loc, name: s.back.hotel.title }, id: '', leg: s.back.leg, leave: s.end - s.back.leg.min });
  return { date: s.date, legs, miss };
}
// 找出連續兩段以上、同樣是步行／單車／開車的部分
function joinLegs(legs, via) {
  const runs = [];
  for (const l of legs) {
    const m = gModeOf(l.leg.mode), last = runs[runs.length - 1];
    if (last && last.mode === m && !l.from.cut && last.pts.length < via + 2) last.pts.push(l.to); else runs.push({ mode: m, pts: [l.from, l.to] });
  }
  return runs.filter(r => r.mode !== 'transit' && r.pts.length > 2);
}
function gRoute(pts, mode) {
  const at = p => `${+p.lat.toFixed(6)},${+p.lon.toFixed(6)}`, q = new URLSearchParams({ api: 1, origin: at(pts[0]), destination: at(pts[pts.length - 1]), travelmode: mode });
  if (pts.length > 2) q.set('waypoints', pts.slice(1, -1).map(at).join('|'));
  return 'https://www.google.com/maps/dir/?' + q;
}
const legSeen = {}, seenKey = l => legKey(l.from, l.to, gModeOf(l.leg.mode));   // 這次打開 App 後看過的路段
function daySheet() {
  const t = trip(), { date, legs, miss } = dayLegs(t, ui.day), runs = joinLegs(legs, viaMax());
  const card = (l, i) => {
    const m = l.leg.mode, info = l.leg.known ? '' : trText(l.leg.tr, date), transit = gModeOf(m) === 'transit', p = l.id && need(t.places, l.id), mine = p && (p.known || {})[legKey(l.from, l.to, m)], seen = legSeen[seenKey(l)];
    return `<li data-leg="${i}"><div class="rk"><b>${i + 1}</b></div><div class="grow"><b>${esc(l.from.name)} → ${esc(l.to.name)}</b>
      <span>${hhmm(l.leave)} 出發，${l.leg.known || info ? '' : '約 '}${dur(l.leg.min)}${info ? '' : `，${l.leg.km.toFixed(1)} 公里`}${l.leg.known ? '（你填的時間）' : !info && transit ? '（估算）' : ''}</span>${info ? `<span class="tr">${info}</span>` : ''}
      <div class="legrow">${p ? `<select data-change="legMode" data-id="${l.id}" aria-label="到${esc(l.to.name)}的交通方式">${opts([['auto', `自動（${MODES[pickMode(l.from, l.to, 'auto')]}）`], ...Object.entries(MODES)], p.mode)}</select>` : `<span>${MODES[m]}</span>`}
      <a class="btn small" target="_blank" rel="noopener noreferrer" data-act="legSeen" data-key="${esc(seenKey(l))}" href="${esc(gmap(l.to, m, l.from))}">地圖</a>
      ${p ? `<label class="mins"><input type="number" inputmode="numeric" min="1" max="1440" placeholder="自填" value="${mine && mine.min ? mine.min : ''}" data-change="legMin" data-id="${l.id}" data-lat="${l.from.lat}" data-lon="${l.from.lon}" data-mode="${m}" aria-label="到${esc(l.to.name)}實際要幾分鐘">分</label>` : ''}</div>${seen ? '<em>看過了</em>' : ''}</div></li>`;
  };
  sheet(`第 ${ui.day + 1} 天怎麼走`, `${legs.length ? `<label>出門時間<input type="time" data-change="dayStart" data-id="start" value="${t.dayStart[ui.day] || '09:00'}"></label>
    <p class="hint">班次會自動填入，改了時間或交通工具會跟著重查。</p>${trStatus() ? `<p class="notice" role="status">${trStatus()}</p>` : ''}
    <ol class="ranks legs">${legs.map(card).join('')}</ol>
    ${runs.length ? `<div><h3>可以一次看的路段</h3><ul class="triplist golist">${runs.map(r => `<li><a target="_blank" rel="noopener noreferrer" href="${esc(gRoute(r.pts, r.mode))}"><b>${{ walking: '步行', bicycling: '單車', driving: '開車' }[r.mode]}，連續 ${r.pts.length - 1} 段</b><span>${r.pts.map(p => esc(p.name)).join(' → ')}</span></a></li>`).join('')}</ul></div>` : ''}
    <p class="hint">${trCredit}自己填分鐘數，就會改用你填的。用 Google 地圖對照時，請把「立即出發」改成 ${dateLabel(date)} 和上面的時間。</p>` : '<p class="blank">這天要有兩個以上有位置的地點，才能算出怎麼走。</p>'}
    ${miss.length ? `<p class="alert">還沒設定位置，沒有算進來：${miss.map(esc).join('、')}</p>` : ''}<p class="error" role="alert"></p>`);
}
// 稍等再重畫，才不會吃掉使用者緊接著的點擊；重畫後保留捲動位置、游標和正在打的字
let dayTimer = 0;
function redrawDay() {
  clearTimeout(dayTimer);
  dayTimer = setTimeout(() => {
    if (!$('#sheet').open || !$('#sheet .legs')) return;
    const box = $('#sheet .sbody'), a = $('#sheet'), y = [box.scrollTop, a.scrollTop], f = document.activeElement, on = f && f.dataset.change && a.contains(f) ? { sel: `#sheet [data-change="${f.dataset.change}"][data-id="${f.dataset.id}"]`, v: f.value, dirty: f.tagName === 'INPUT' && f.value !== f.defaultValue } : null;
    daySheet();
    $('#sheet .sbody').scrollTop = y[0]; a.scrollTop = y[1];
    const el = on && $(on.sel);
    if (el) { el.focus({ preventScroll: true }); if (on.dirty) el.value = on.v; }
  }, 350);
}
ACT.gDay = daySheet;
const setStart = CHANGE.dayStart;
CHANGE.dayStart = el => { setStart(el); redrawDay(); };
ACT.legSeen = el => { legSeen[el.dataset.key] = true; redrawDay(); };
CHANGE.legMode = el => { const { id } = el.dataset, v = el.value; if (mutate(() => { need(trip().places, id).mode = v; })) redrawDay(); };
CHANGE.legMin = el => {
  const { id, mode } = el.dataset, from = fromOf(el), v = el.value === '' ? null : Math.round(+el.value);
  if (v !== null && !(v >= 1 && v <= 1440)) return complain('分鐘數請填 1 到 1440。');
  const ok = mutate(() => {
    const p = need(trip().places, id), k = legKey(from, p, mode), now = { ...((p.known || {})[k] || {}) };
    if (v === null) delete now.min; else now.min = v;
    p.known = { ...(p.known || {}) };
    if (Object.keys(now).length) p.known[k] = now; else delete p.known[k];
  });
  if (ok) redrawDay();
};

/* ---------- 整趟 → KML，給 Google「我的地圖」匯入 ---------- */
function buildKml(t, { wish, notes }) {
  const x = s => esc(String(s ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')), abgr = c => 'ff' + c.slice(5, 7) + c.slice(3, 5) + c.slice(1, 3), at = (lat, lon) => `${+lat.toFixed(6)},${+lon.toFixed(6)}`.split(',').reverse().join(',');
  const style = (id, c) => `<Style id="${id}"><IconStyle><color>${abgr(c)}</color><Icon><href>https://maps.google.com/mapfiles/kml/paddle/wht-blank.png</href></Icon></IconStyle><LineStyle><color>${abgr(c)}</color><width>4</width></LineStyle></Style>`;
  const pin = (p, name, desc, st) => `<Placemark><name>${x(name)}</name><description>${x(desc)}</description><styleUrl>#${st}</styleUrl><Point><coordinates>${at(p.lat, p.lon)}</coordinates></Point></Placemark>`;
  let count = 0; const miss = [];
  const days = Array.from({ length: dayCount(t) }, (_, d) => {
    const s = schedule(t, d, routes), st = 'd' + d % 7, lines = []; let last = null;
    const pins = s.rows.map((r, i) => {
      const p = r.stop;
      if (!hasLoc(p)) { miss.push(p.name); return ''; }
      count++;
      return pin(p, `第${d + 1}天-${i + 1} ${p.name}`, [`${dateLabel(s.date)} ${hhmm(r.arrive)} 到${p.stay ? `，停留 ${dur(p.stay)}` : ''}`, p.fixed ? `預約時間 ${p.fixed}` : '', notes && !p.bookingId ? p.note : ''].filter(Boolean).join('\n'), st);
    }).join('');
    for (const l of s.legs) {
      const pts = (l.line && l.line.length > 1 ? l.line : [[l.from.lat, l.from.lon], [l.to.lat, l.to.lon]]).map(([a, b]) => at(a, b)), from = legKey(l.from, l.from, '');
      if (last === from) lines[lines.length - 1].push(...pts); else lines.push(pts);
      last = legKey(l.to, l.to, '');
    }
    return pins || lines.length ? `<Folder><name>${x(`第 ${d + 1} 天 ${dateLabel(s.date)}`)}</name>${pins}${lines.map((c, i) => `<Placemark><name>第 ${d + 1} 天路線${lines.length > 1 ? ' ' + (i + 1) : ''}</name><styleUrl>#${st}</styleUrl><LineString><tessellate>1</tessellate><coordinates>${c.join(' ')}</coordinates></LineString></Placemark>`).join('')}</Folder>` : '';
  }).join('');
  const hotels = t.bookings.filter(b => b.type === 'hotel' && b.loc && hasLoc(b.loc)), list = wish ? wishOf(t).filter(hasLoc) : [];
  count += hotels.length + list.length;
  return { count, miss, text: `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${x(t.name)}</name>${LINE_COLORS.map((c, i) => style('d' + i, c)).join('')}${style('hotel', '#1B2F45')}${style('wish', '#7A8791')}${days}${hotels.length ? `<Folder><name>住宿</name>${hotels.map(b => pin(b.loc, `住宿：${b.title}`, `${dateLabel(b.date)} 到 ${dateLabel(b.endDate)}`, 'hotel')).join('')}</Folder>` : ''}${list.length ? `<Folder><name>想去清單</name>${list.map(p => pin(p, p.name, notes ? p.note : '', 'wish')).join('')}</Folder>` : ''}</Document></kml>` };
}
// 直接在一般的 Google 地圖打開某一天：多站路線只支援開車或走路，站數太多就分段
function dayLinks(t, day) {
  const { legs } = dayLegs(t, day), runs = [], out = [], max = viaMax() + 1;
  for (const l of legs) {
    if (!runs.length || l.from.cut) runs.push({ pts: [l.from], walk: true });
    const r = runs[runs.length - 1]; r.pts.push(l.to); if (l.leg.mode !== 'walk') r.walk = false;
  }
  for (const r of runs) for (let i = 0; i < r.pts.length - 1; i += max) { const pts = r.pts.slice(i, i + max + 1); out.push({ pts, url: gRoute(pts, r.walk ? 'walking' : 'driving') }); }
  if (!legs.length) { const p = stopsOf(t, day).find(hasLoc); if (p) out.push({ pts: [p], url: gmap(p, 'transit') }); }
  return out;
}
const dayLinkItems = (t, day, title) => dayLinks(t, day).map((x, i, l) => `<li><a target="_blank" rel="noopener noreferrer" href="${esc(x.url)}"><b>${title}${l.length > 1 ? `（${i + 1}／${l.length}）` : ''}</b><span>${x.pts.map(p => esc(p.name)).join(' → ')}</span></a></li>`).join('');
const gNote = '<p class="hint">Google 地圖的多站路線只能用開車或走路顯示。搭車的班次請看 App。</p>';
ACT.gTrip = () => {
  const t = trip(), list = Array.from({ length: dayCount(t) }, (_, d) => dayLinkItems(t, d, `第 ${d + 1} 天 ${dateLabel(addDays(t.start, d))}`)).join('');
  sheet('在 Google 地圖打開', `${list ? `<ul class="triplist golist">${list}</ul>${gNote}` : '<p class="blank">還沒有任何有位置的地點。</p>'}
    <details><summary>下載整趟的地圖檔</summary><p class="hint">給 Google「我的地圖」匯入用，可以一次看到全部天數。檔案有住宿名稱和位置，不含訂位代號、電話和花費。</p>
    <label class="check"><input type="checkbox" name="wish" checked><span>包含想去清單</span></label><label class="check"><input type="checkbox" name="notes"><span>包含地點的備註</span></label>
    <button type="button" class="btn wide" data-act="gKml">下載檔案</button></details><p class="error" role="alert"></p>`);
};
ACT.gKml = () => {
  const f = $('#sheet form').elements, t = trip(), r = buildKml(t, { wish: f.wish.checked, notes: f.notes.checked });
  if (!r.count) return complain('還沒有任何有位置的地點。');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([r.text], { type: 'application/vnd.google-earth.kml+xml' }));
  a.download = `${t.name.replace(/[\\/:*?"<>|]/g, '_')}_Google地圖.kml`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  complain(`已下載 ${r.count} 個地點${r.miss.length ? `。${r.miss.length} 個還沒有位置，沒有放進去：${r.miss.join('、')}` : ''}`);
};
