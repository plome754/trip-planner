// 交通工具比較、景點門票比價（連到訂位）。

/* ---------- 交通工具比較 ---------- */
const MODE_INFO = {
  walk: ['免費', '不用等車，最自由'], bike: ['低', '可以隨停隨走，要先找到租借點'],
  subway: ['低', '不怕塞車，時間比較準'], bus: ['低', '站點多、票價低，但會遇到塞車'],
  train: ['中', '距離長時比較快，要先看班次'], taxi: ['高', '最省力，適合行李多或深夜'], drive: ['中高', '時間自由，要另外找停車位'],
};
const SORTS = { all: '綜合', fast: '最快', cheap: '最省錢' };
const modeTime = r => `${r.known ? '' : '約 '}${dur(r.min)}`;
let compareSheet = function (id, from) {
  const t = trip(), p = need(t.places, id), sort = SORTS[ui.sort] ? ui.sort : 'all';
  const list = compareModes(from, p, p.known, routes, c => c * (twdPer(t.cur) || 1), sort, t.places.some(x => x.mode === 'drive'));
  ui.compare = { id, from };
  const fast = Math.min(...list.map(r => r.min)), at = `data-id="${id}" data-lat="${from.lat}" data-lon="${from.lon}"`;
  sheet(`怎麼去 ${p.name}`, `<div class="compare"><div class="row sorts" role="group" aria-label="排序方式">${Object.entries(SORTS).map(([k, v]) => `<button type="button" class="btn small" data-act="modeSort" data-sort="${k}" aria-pressed="${k === sort}">${v}</button>`).join('')}</div>
    ${p.mode !== 'auto' ? `<button type="button" class="link" data-act="pickMode" data-id="${id}" data-mode="auto">改回自動選擇</button>` : ''}<ol class="ranks">${list.map((r, i) => `<li${r.mode === p.mode ? ' class="on"' : ''}><div class="rk"><b>${i + 1}</b></div><div class="grow"><b>${MODES[r.mode]}，${modeTime(r)}${r.min === fast ? ' <em>最快</em>' : ''}${i === 0 && sort === 'all' ? ' <em>推薦</em>' : ''}</b>
      <span>${r.cost != null ? `每人 ${money(r.cost, t.cur)}` : `費用：${MODE_INFO[r.mode][0]}`}，${MODE_INFO[r.mode][1]}${r.known ? '（時間是你填的）' : r.tr ? '（依班次）' : r.real ? '（依實際道路計算）' : ROAD_OF[r.mode] ? '' : '（依距離估算）'}</span>${r.tr && !r.known ? `<span>${trText(r.tr, r.tr.date)}</span>` : ''}
      <div class="row"><button type="button" class="btn small" data-act="pickMode" data-id="${id}" data-mode="${r.mode}">${r.mode === p.mode ? '目前使用' : '選這個'}</button><button type="button" class="btn small" data-act="knownMode" ${at} data-mode="${r.mode}">自己填時間</button><a class="btn small" target="_blank" rel="noopener" href="${esc(gmap(p, r.mode, from))}">地圖</a></div></div></li>`).join('')}</ol>
    <p class="hint">會自動查地鐵、公車和火車的班次，查不到的用距離估算。你也可以自己填時間和費用，排名會優先用你填的數字。</p>
    <p class="hint">綜合排名同時考慮時間、費用和走路多寡。開車會多算租車和停車的負擔；行程裡只要有一段選了開車，就當作你有車，不再多算。塞車時間沒有算進去。</p></div>`);
  const legs = ['walk', 'bike', 'drive'].map(m => makeLeg(from, p, m, routes)).filter(l => l && l.km < 100);
  fetchRoutes(legs, routes, () => { store('tp-routes', routes); if ($('#sheet').open && $('#sheet .compare') && ui.compare && ui.compare.id === id) compareSheet(id, from); });
};
const fromOf = el => ({ lat: +el.dataset.lat, lon: +el.dataset.lon });
ACT.compare = el => compareSheet(el.dataset.id, fromOf(el));
ACT.modeSort = el => { ui.sort = el.dataset.sort; compareSheet(ui.compare.id, ui.compare.from); };
ACT.pickMode = el => { const { id, mode } = el.dataset; if (mutate(() => { need(trip().places, id).mode = mode; }, mode === 'auto' ? '已改回自動選擇' : `已改成${MODES[mode]}`, true)) closeSheet(); };
ACT.knownMode = el => {
  const t = trip(), { id, mode } = el.dataset, from = fromOf(el), p = need(t.places, id), now = (p.known || {})[legKey(from, p, mode)] || {};
  ui.compare = { id, from, mode };
  sheet(`${MODES[mode]}的實際時間`, `<p class="hint">從 Google 地圖或當地交通網站查到後填在這裡。留白儲存會改回估算。</p>
    <label>全程幾分鐘（含走路和等車）<input name="min" type="number" inputmode="numeric" min="1" max="1440" value="${now.min ?? ''}"></label>
    <label>每人費用（${esc(CUR_NAMES[t.cur] || t.cur)}，選填）<input name="cost" type="number" inputmode="decimal" step="any" min="0" value="${now.cost ?? ''}"></label><p class="error" role="alert"></p>`, 'known');
};
FORM.known = f => {
  const { id, from, mode } = ui.compare, min = f.elements.min.value, cost = f.elements.cost.value;
  const ok = mutate(() => {
    const p = need(trip().places, id), k = legKey(from, p, mode), v = {};
    if (min !== '') v.min = Math.round(+min);
    if (cost !== '') v.cost = +cost;
    p.known = { ...(p.known || {}) };
    if (Object.keys(v).length) p.known[k] = v; else delete p.known[k];
  });
  if (ok) { compareSheet(id, from); toast('已更新，排名重新計算'); }
};

/* ---------- 門票比價 ---------- */
const PERKS = { cancel: '可免費取消', fast: '免排隊', extra: '含額外項目' };
// 售票網站不開放程式讀取價格，所以只提供搜尋連結，由使用者填價格
const SITES = [['官方網站', q => `${q} 官方網站 門票`], ['Klook', q => `${q} site:klook.com`], ['KKday', q => `${q} site:kkday.com`], ['Trip.com', q => `${q} site:trip.com`], ['GetYourGuide', q => `${q} site:getyourguide.com`], ['Tiqets', q => `${q} site:tiqets.com`]];
const siteLink = (q, make) => 'https://www.google.com/search?' + new URLSearchParams({ q: make(q) });
const outLink = (url, label, cls = 'btn small') => url ? `<a class="${cls}" target="_blank" rel="noopener noreferrer" href="${esc(url)}">${label}</a>` : '';
const ticketOf = (t, p) => t.tickets.find(x => x.placeId === p.id) || (p.bookingId ? t.tickets.find(x => x.bookingId === p.bookingId) : undefined);
const ranked = tk => rankOffers(tk ? tk.offers : [], twdPer);
const offerPrice = r => `${money(r.o.price, r.o.cur)}${r.o.cur !== 'TWD' && r.twd !== null ? `（${money(r.twd)}）` : ''}`;
function ticketLabel(t, p) {
  const tk = ticketOf(t, p), list = ranked(tk).filter(r => r.rank);
  return tk && tk.bookingId ? '門票已訂' : list.length ? `門票比價（${list.length} 家）` : '門票比價';
}
function ticketSheet(placeId) {
  const t = trip(), p = byId(t.places, placeId), tk = t.tickets.find(x => x.placeId === placeId) || (p && ticketOf(t, p)), name = tk ? tk.name : need(t.places, placeId).name;
  const list = ranked(tk), n = Math.max(1, t.people.length), today = nowIn('Asia/Taipei').date, booked = tk && tk.bookingId && byId(t.bookings, tk.bookingId), q = `${name} ${t.city}`;
  ui.ticket = { placeId, name };
  sheet(`門票比價：${name}`, `${booked ? `<div class="notice"><b>已建立訂位：${esc(booked.title)}</b><div class="row"><button type="button" class="btn small" data-act="editBooking" data-id="${booked.id}">查看訂位</button></div></div>` : ''}
    ${list.length ? `<ol class="ranks">${list.map(r => { const o = r.o, old = o.at ? diffDays(o.at, today) : 0; return `<li${tk.offerId === o.id && booked ? ' class="on"' : ''}><div class="rk"><b>${r.rank || '–'}</b></div><div class="grow"><b>${esc(o.site)}${r.rank === 1 && list.length > 1 ? ' <em>CP 值最高</em>' : ''}${r.low ? ' <em>最便宜</em>' : ''}</b>
      <span>每人 ${offerPrice(r)}${n > 1 && r.twd !== null ? `，${n} 人共 ${money(r.twd * n)}` : ''}</span>
      <span>${r.rank ? `${r.score} 分${r.low ? '' : `，比最便宜的貴 ${money(r.more)}`}` : '沒有這個貨幣的匯率，無法排名'}</span>
      <span>${[...Object.keys(PERKS).filter(k => o[k]).map(k => PERKS[k]), o.note].filter(Boolean).map(esc).join('，')}</span>
      ${o.at ? `<span class="${old > 7 ? 'late' : ''}">${dateLabel(o.at)}查的價格${old > 7 ? '，請再確認一次' : ''}</span>` : ''}
      <div class="row">${outLink(o.url, '開啟網站')}<button type="button" class="btn small" data-act="editOffer" data-id="${o.id}">編輯</button>${booked || !p ? '' : `<button type="button" class="btn small" data-act="bookOffer" data-id="${o.id}">買好了，建立訂位</button>`}</div></div></li>`; }).join('')}</ol>
      <p class="hint">分數滿分 100：價格佔 70 分，越接近最低價越高；可免費取消、免排隊、含額外項目各 10 分。請用同一天、同一種票來比。</p>` : '<p>先按下面的連結打開售票網頁，把整頁內容複製後貼回來，App 會找出價格、換算成台幣並排名。</p>'}
    <button type="button" class="btn main" data-act="pasteOffer">貼上網頁內容，自動找價格</button><button type="button" class="btn" data-act="addOffer">自己填價格</button>
    <div><h3>去哪裡找票</h3><div class="row">${SITES.map(([s, make]) => outLink(siteLink(q, make), s)).join('')}</div>
    <p class="hint">連結會用 Google 搜尋該網站。這些網站不開放 App 自動讀取價格，所以要請你複製貼上，或自己填。不是每個景點都要買票。</p></div>`);
}
function offerSheet(o, preset, notice = '') {
  const t = trip(), x = o || { site: '', url: '', price: '', cur: t.cur, at: nowIn('Asia/Taipei').date, note: '', ...preset };
  ui.editing = o ? o.id : null;
  const curs = [...new Set([t.cur, 'TWD', ...Object.keys(CUR_NAMES)])].map(c => [c, `${CUR_NAMES[c] || c} ${c}`]);
  sheet(o ? '編輯價格' : preset ? '確認價格' : '填入價格', `${notice}<label>網站<input name="site" required list="sites" value="${esc(x.site)}" placeholder="例如：Klook"></label><datalist id="sites">${SITES.map(s => `<option value="${s[0]}">`).join('')}</datalist>
    <label>這張票的網址<input name="url" inputmode="url" autocomplete="off" value="${esc(x.url)}" placeholder="貼上網址，之後可以直接打開"></label>
    <div class="two"><label>每人總價（含手續費）<input name="price" type="number" inputmode="decimal" step="any" min="0" required value="${esc(x.price)}"></label><label>貨幣<select name="cur">${opts(curs, x.cur)}</select></label></div>
    <fieldset><legend>條件</legend>${Object.entries(PERKS).map(([k, v]) => `<label class="chip"><input type="checkbox" name="${k}"${x[k] ? ' checked' : ''}><span>${v}</span></label>`).join('')}</fieldset>
    <label>備註<input name="note" value="${esc(x.note)}" placeholder="例如：含導覽、限平日"></label>
    <label>查價日期<input name="at" type="date" value="${esc(x.at)}"></label><p class="error" role="alert"></p>`, 'offer', o ? `<button type="button" class="btn danger" data-act="delOffer" data-id="${o.id}">刪除</button>` : '');
  beginEdit(o, readOffer);
}
function readOffer(f) {
  const v = Object.fromEntries(new FormData(f));
  return { site: v.site.trim(), url: cleanUrl(v.url), price: Number(v.price), cur: v.cur, cancel: !!v.cancel, fast: !!v.fast, extra: !!v.extra, note: v.note.trim(), at: v.at };
}
/* ---------- 貼上網頁內容，自動找價格 ---------- */
// 只處理使用者自己複製貼上的文字；內容不上傳，也不儲存，只留下找到的價格
const MONEY_WORDS = {
  TWD: 'NT$ NTD TWD 新台幣 新臺幣 台幣 臺幣', HKD: 'HK$ HKD 港幣', MOP: 'MOP$ MOP 澳門幣', USD: 'US$ USD 美元 美金', SGD: 'SG$ S$ SGD', AUD: 'AU$ A$ AUD 澳幣', NZD: 'NZ$ NZD 紐幣', CAD: 'CA$ C$ CAD 加幣',
  JPY: 'JP¥ JPY 日圓 日幣 日元 円', CNY: 'CN¥ CNY RMB 人民幣', KRW: '₩ KRW 韓元 韓幣 원', THB: '฿ THB 泰銖 บาท', VND: '₫ VND 越南盾', MYR: 'RM MYR', PHP: '₱ PHP', IDR: 'Rp IDR 印尼盾', EUR: '€ EUR 歐元', GBP: '£ GBP 英鎊', CHF: 'CHF', CZK: 'Kč CZK', TRY: '₺ TRY',
  $: '$', '¥': '¥', 元: '元',
};
const MONEY_OF = Object.fromEntries(Object.entries(MONEY_WORDS).flatMap(([c, w]) => w.split(' ').map(x => [x, c])));
const MONEY_RE = (() => {
  const alt = list => list.sort((a, b) => b.length - a.length).map(w => w.replace(/[$.]/g, '\\$&')).join('|'), all = Object.keys(MONEY_OF);
  const num = '\\d{1,3}(?:[,.]\\d{3})+(?:[.,]\\d{1,2})?(?!\\d)|\\d+(?:[.,]\\d{1,2})?(?!\\d)';
  const code = all.filter(w => /^[A-Z]{2,3}$/.test(w)), cjk = all.filter(w => /[\u0E00-\u0E7F\u4E00-\u9FFF\uAC00-\uD7A3]/.test(w)), sign = all.filter(w => !code.includes(w) && !cjk.includes(w));
  return new RegExp(`(?<![A-Za-z])(${alt(all.filter(w => w !== '元'))})\\.?\\s{0,3}(${num})|(?<![\\d.,])(${num})\\s?(?:(${alt(code)})(?![A-Za-z]|\\s*\\d)|(${alt(sign)})(?![A-Za-z\\d])|(${alt(cjk)}))`, 'g');
})();
function moneyNum(s) {
  const m = /[.,](\d{1,2})$/.exec(s);
  return +((m ? s.slice(0, m.index) : s).replace(/[.,]/g, '') + (m ? '.' + m[1] : ''));
}
// [沒有這個條件的說法, 有這個條件的說法]；先拿掉否定句，再找肯定句
const PERK_WORDS = {
  cancel: [/(?:不可|不能|無法|不得|不提供|不支援|恕不|概不|不接受|不適用)[^，。；,;]{0,6}(?:取消|退款|退費|退票|退換)|不可退|取消不可|キャンセル不可|non-?\s?refundable|no refunds?|(?:not?|cannot be) (?:free cancell?ation|cancell?ed|refunded)/gi, /免費取消|免費退|隨時取消|全額退(?:款|費)|無料キャンセル|キャンセル無料|free cancell?ation|cancel for free|full refund/i],
  fast: [/(?:不含|不包含|不包括|非|無法|不可|沒有|不提供)[^，。；,;]{0,4}(?:免排隊|快速通關|快速入場|優先入場)|(?:no|not|without) (?:skip[- ]the[- ]line|fast[- ]track|priority)/gi, /免排隊|不用排隊|無需排隊|快速通關|快速入場|優先入場|skip[- ]the[- ]line|fast[- ]track|priority (?:entry|entrance|access|admission)/i],
  extra: [/(?:不含|不包含|不包括|未含|需另購|需自費)[^，。；,;]{0,12}|(?:not included|excludes?|without)[^,.;]{0,30}/gi, /(?:[內包]?含|附)(?:贈|送)?[^，。；,;]{0,6}(?:導覽|導遊|餐|飲|接送|紀念品|車票|門票券)|贈送|套票|語音導覽|\baudio guide\b|(?:includes?|with) [^,.;]{0,20}(?:guide|meal|lunch|dinner|drink|transfer|pick-?up)/i],
};
function perksIn(lines) {
  const out = {};
  for (const k in PERK_WORDS) {
    const [no, yes] = PERK_WORDS[k];
    let y = '', n = '';
    for (const l of lines) { if (!n && l.search(no) >= 0) n = l; if (!y && yes.test(l.replace(no, ' '))) y = l; }
    if (y || n) out[k] = { on: !!y && !n, mixed: !!y && !!n, from: (y || n).slice(0, 40) };
  }
  return out;
}
const MORE_RE = /^(?:你可能也?會?(?:也)?喜歡|您可能也?會?喜歡|猜你喜歡|相關(?:商品|行程|體驗|推薦)|推薦(?:商品|行程|體驗)|類似(?:體驗|商品|行程)|其他人也|最近瀏覽|更多.{0,8}(?:體驗|行程|商品)|you (?:might|may) also like|similar (?:experiences|activities)|recently viewed|customers also)/i;
const OFF_BEFORE = /(?:省下?|現折|再折|折抵|折價|折扣|回饋|滿|優惠券|優惠碼|折|save|coupon|discount(?: of)?|cashback|spend)\s*(?:了|最高|:|up to)?\s*-?\s*$/i, OFF_AFTER = /^\s*(?:折扣|折價|優惠券|回饋|的?折抵|off\b|discount|cashback|coupon)/i;
const OLD_BEFORE = /(?:原價|定價|市價|原售價|original(?: price)?|was|regular price)\s*:?\s*$/i;
const KID = /兒童|小童|孩童|幼兒|嬰兒|學生|敬老|長者|優待|\b(?:child(?:ren)?|kids?|infant|youth|student|senior)\b/i;
const TICKET_WORD = /票|券|套組|方案|\b(?:tickets?|pass|admission|entry|tour|combo)\b/i;
const DULL = /^(?:選擇|請選擇|立即(?:預訂|預定|購買)|預訂|加入購物車|查看.*|詳情|數量|每人|起|成人價|價格|售價|優惠價|特價|from|per person|select|book now|add to cart|see details|new|bestseller|show what.s included|available .*|tiqets. choice|check availability|最新|熱賣|熱銷|最早可.*|可使用日期.*|已售.*|.*(?:人參加過|則評價|個已訂)|view .*|[^\p{L}]*|klook(?: 客路)?|kkday|trip\.com|getyourguide|tiqets)$/iu;
// 這行只是在寫條件，不是票種名稱
const onlyPerk = l => PERK_WORDS.cancel.some(r => l.search(r) >= 0) || ['fast', 'extra'].some(k => l.search(PERK_WORDS[k][0]) >= 0 || (l.search(PERK_WORDS[k][1]) >= 0 && l.replace(PERK_WORDS[k][1], '').replace(/[^\p{L}]/gu, '').length < 3));
const siteOf = url => { try { const h = new URL(url).hostname; return ['klook.com', 'kkday.com', 'trip.com', 'getyourguide.com', 'tiqets.com'].findIndex(d => h === d || h.endsWith('.' + d)); } catch { return -1; } };
function guessCur(sign, home) {
  if (sign === '$') return ['USD', 'HKD', 'SGD', 'AUD', 'NZD', 'CAD', 'MOP'].includes(home) ? home : 'TWD';
  if (sign === '¥') return home === 'CNY' ? 'CNY' : 'JPY';
  return home === 'CNY' ? 'CNY' : 'TWD';
}
function readOfferText(raw, home, url = '') {
  let lines = String(raw).slice(0, 300000).normalize('NFKC').replace(/[\u200B-\u200D\uFEFF]/g, '').split(/\r?\n/).map(l => l.replace(/\s+/g, ' ').trim().slice(0, 2000)).filter(Boolean);
  // 貨幣和數字被拆成兩行時接回來；1 234 € 這種用空格分千位的也合起來
  for (let i = 0; i < lines.length - 1; i++) if (MONEY_OF[lines[i]] && /^\d/.test(lines[i + 1])) lines.splice(i, 2, `${lines[i]} ${lines[i + 1]}`);
  lines = lines.map(l => l.replace(/(?<![\d.,])\d{1,3}(?: \d{3})+(?= ?(?:Kč|€|₫|CZK|EUR|VND)(?![A-Za-z\d]))/g, s => s.replace(/ /g, '')));
  const scan = list => {
    const out = [];
    list.forEach((l, i) => {
      const hits = [...l.matchAll(MONEY_RE)];
      hits.forEach(m => {
        const sign = MONEY_OF[m[1] || m[4] || m[5] || m[6]], price = moneyNum(m[2] || m[3]), before = l.slice(Math.max(0, m.index - 16), m.index), after = l.slice(m.index + m[0].length, m.index + m[0].length + 16);
        if (!(price > 0 && price < 1e9) || OFF_BEFORE.test(before) || OFF_AFTER.test(after)) return;
        const vague = !CUR_NAMES[sign];
        out.push({ i, price, cur: vague ? guessCur(sign, home) : sign, vague, old: OLD_BEFORE.test(before), from: /^\s*起|^\s*\/?\s*人?起/.test(after) || /(?:from|最低)\s*:?\s*$/i.test(before) || (m.index === 0 && /^(?:from|最低)$/i.test(list[i - 1] || '')), total: /(?:總計|合計|總價|總金額|小計|total)\s*:?\s*$/i.test(before), rest: l.replace(MONEY_RE, ' ').replace(/\s+/g, ' ').trim() });
      });
    });
    return out;
  };
  const cut = lines.findIndex(l => l.length < 40 && MORE_RE.test(l));
  let found = scan(cut > 0 ? lines.slice(0, cut) : lines);
  if (cut > 0) { if (found.length) lines = lines.slice(0, cut); else found = scan(lines); }
  const priced = new Set(found.map(x => x.i));
  // 票種名稱：先看同一行，再往上找最近的一行文字
  found.forEach(x => {
    x.top = x.i; x.label = '';
    const own = x.rest.replace(/^(?:原價|定價|市價|優惠價|特價|售價|每人|from|total|總計|合計|起)\s*:?\s*|\s*(?:\/\s*人|起|每人|per person)+$/gi, '').trim();
    if (own.length > 1 && own.length <= 60 && !DULL.test(own)) x.label = own;
    else for (let j = x.i - 1; j >= Math.max(0, x.i - 9); j--) {
      const l = lines[j];
      if (priced.has(j)) { if (j < x.i - 1) break; continue; }
      if (l.length > 90 || l.length < 2 || DULL.test(l) || onlyPerk(l)) continue;
      const named = TICKET_WORD.test(l);   // 有「票」、ticket 之類字眼的優先，沒有就用最近的一行
      if (named || (!x.label && j >= x.i - 6)) { x.label = l; x.top = j; }
      if (named) break;
    }
    x.kid = KID.test(x.label);
  });
  // 條件：先看這張票自己的段落，沒寫才用頁面開頭的（不拿別種票的條件來用）
  const tops = [...new Set(found.map(x => x.top))].sort((a, b) => a - b), many = tops.length > 1, page = perksIn(many ? lines.slice(0, tops[0]) : lines);
  found.forEach(x => {
    const next = tops.find(n => n > x.i), own = perksIn(lines.slice(x.top, next ?? Math.min(lines.length, x.i + 8)));
    x.perks = Object.fromEntries(Object.keys(PERKS).map(k => [k, own[k] || (page[k] ? { ...page[k], page: many } : null)]).filter(p => p[1]));
  });
  const seen = new Set(), key = x => [x.price, x.cur, x.label].join('|');
  let offers = found.filter(x => !seen.has(key(x)) && seen.add(key(x)));
  if (offers.some(x => !x.old)) offers = offers.filter(x => !x.old);
  const text = lines.join('\n').toLowerCase(), names = SITES.slice(1).map(s => s[0]), count = names.map(n => text.split(n.toLowerCase()).length - 1), best = Math.max(...count), byUrl = siteOf(url);
  const site = byUrl >= 0 ? names[byUrl] : !url && best > 0 && count.filter(n => n === best).length === 1 ? names[count.indexOf(best)] : '';
  return { site, url, total: offers.length, offers: offers.slice(0, 40).map(({ price, cur, vague, from, total, label, kid, perks }) => ({ price, cur, vague, from, total, label, kid, perks })) };
}
function pasteSheet() {
  sheet('貼上網頁內容', `<p>在售票網頁全選、複製，再貼到下面。App 會找出價格和條件，你確認後才會儲存。</p>
    <label>網頁內容<textarea name="text" rows="8" required placeholder="在這裡貼上"></textarea></label>
    <label>這張票的網址（選填）<input name="url" inputmode="url" autocomplete="off" placeholder="貼上網址，之後可以直接打開"></label><p class="error" role="alert"></p>
    <p class="hint">請先在網頁選好日期和人數再複製。內容只在這台裝置上處理，不會上傳，也不會保留。</p>`, 'paste');
  $('#sheet footer .main').textContent = '找出價格';
}
ACT.pasteOffer = pasteSheet;
FORM.paste = f => {
  const url = cleanUrl(f.elements.url.value);
  if (f.elements.url.value.trim() && !url) return complain('網址格式不對，請貼上 http 或 https 開頭的網址。');
  const r = ui.pasted = readOfferText(f.elements.text.value, trip().cur, url);
  if (!r.offers.length) return complain('找不到價格。請確認複製的內容有包含金額和貨幣（例如 NT$620），或改用「自己填價格」。');
  if (r.offers.length === 1) return pickPrice(0);
  sheet('是哪一種票？', `<p>找到 ${r.total} 個價格${r.total > r.offers.length ? `，先列出前 ${r.offers.length} 個` : ''}。請選你要比較的那一個。</p>
    <ul class="triplist">${r.offers.map((o, i) => `<li><button type="button" data-act="pickPrice" data-i="${i}"><b>${money(o.price, o.cur)}</b><span>${esc(o.label || '沒有找到票種名稱')}</span>${warnings(o).length ? `<span class="late">${warnings(o).join('，')}</span>` : ''}</button></li>`).join('')}</ul>
    <button type="button" class="btn wide" data-act="pasteOffer">都不對，重新貼上</button>`);
};
const warnings = o => [o.vague && '貨幣是猜的', o.from && '這是「起」價，實際可能更高', o.total && '可能是總價，不是每人價格', o.kid && '可能不是成人票'].filter(Boolean);
function pickPrice(i) {
  const r = ui.pasted, o = r.offers[i], p = o.perks, warn = warnings(o);
  const say = Object.keys(PERKS).map(k => !p[k] ? `${PERKS[k]}：網頁沒有寫到` : `${PERKS[k]}：${p[k].mixed ? '寫法不一致，請自己確認' : p[k].on ? '有' : '沒有'}（${p[k].page ? '頁面開頭寫' : '網頁寫'}「${p[k].from}」）`);
  offerSheet(null, { site: r.site, url: r.url, price: o.price, cur: o.cur, note: o.label, ...Object.fromEntries(Object.keys(PERKS).map(k => [k, !!(p[k] && p[k].on)])) },
    `<div class="notice"><b>還沒儲存，請先核對</b>${warn.length ? `<p class="late">${warn.join('，')}</p>` : ''}<ul>${say.map(s => `<li>${esc(s)}</li>`).join('')}</ul>${r.site ? '' : '<p>看不出是哪個網站，請自己填。</p>'}</div>`);
}
ACT.pickPrice = el => pickPrice(+el.dataset.i);

const curTicket = t => { const p = byId(t.places, ui.ticket.placeId); return t.tickets.find(x => x.placeId === ui.ticket.placeId) || (p && ticketOf(t, p)); };
const curOffer = id => need((curTicket(trip()) || { offers: [] }).offers, id);
ACT.ticket = el => ticketSheet(el.dataset.id);
ACT.addOffer = () => offerSheet();
ACT.editOffer = el => offerSheet(curOffer(el.dataset.id));
ACT.delOffer = el => {
  const id = el.dataset.id, pid = ui.ticket.placeId;
  if (mutate(() => { const tk = curTicket(trip()); need(tk.offers, id); tk.offers = tk.offers.filter(o => o.id !== id); }, '', true)) { ticketSheet(pid); toast('已刪除這個價格', true); }
};
FORM.offer = f => {
  const id = ui.editing, now = readOffer(f), { placeId, name } = ui.ticket;
  if (f.elements.url.value.trim() && !now.url) return complain('網址格式不對，請貼上 http 或 https 開頭的網址。');
  const ok = mutate(() => {
    const t = trip();
    let tk = curTicket(t);
    if (!tk) { need(t.places, placeId); tk = { id: uid(), placeId, name, bookingId: '', offerId: '', offers: [] }; t.tickets.push(tk); }
    if (id) { const o = need(tk.offers, id); Object.assign(o, mergeEdit(o, now)); } else tk.offers.push({ id: uid(), ...now });
  });
  if (ok) { ticketSheet(placeId); toast('已儲存，排名重新計算'); }
};
ACT.bookOffer = el => {
  const t = trip(), o = curOffer(el.dataset.id), tk = curTicket(t), p = need(t.places, ui.ticket.placeId);
  bookingSheet(null, { type: 'ticket', title: tk.name, date: addDays(t.start, p.day ?? 0), time: p.fixed || '', lead: BOOKING_TYPES.ticket.lead, loc: hasLoc(p) ? { name: p.name, address: p.address, lat: p.lat, lon: p.lon } : null, url: o.url, note: `${o.site}，每人 ${money(o.price, o.cur)}` });
  ui.fromTicket = { id: tk.id, offer: o.id };
};
// 訂位和原本的景點接在一起，行程裡不會多出一個重複的
function linkTicket(t, b, link) {
  const tk = need(t.tickets, link.id), p = byId(t.places, tk.placeId);
  tk.bookingId = b.id; tk.offerId = link.offer;
  if (p && !p.bookingId) p.bookingId = b.id;
}
ACT.delBooking = el => {
  const id = el.dataset.id;
  if (mutate(() => {
    const t = trip(), tk = t.tickets.find(x => x.bookingId === id), p = tk && t.places.find(x => x.bookingId === id);
    if (p) { delete p.bookingId; Object.assign(p, { name: tk.name, fixed: '', lead: 0, after: 0, out: null }); }   // 退票後景點還在
    if (tk) { tk.bookingId = ''; tk.offerId = ''; }
    t.bookings = t.bookings.filter(b => b.id !== id); t.places = t.places.filter(x => x.bookingId !== id);
  }, '已刪除訂位', true)) closeSheet();
};
ACT.delPlace = el => {
  const id = el.dataset.id;
  if (mutate(() => { const t = trip(); t.places = t.places.filter(p => p.id !== id); t.tickets = t.tickets.filter(x => x.placeId !== id); }, '已刪除地點', true)) closeSheet();
};
ACT.pickTicket = () => {
  const list = trip().places.filter(p => !p.bookingId);
  if (!list.length) return toast('請先在「行程」加入景點');
  sheet('哪個景點的門票？', `<ul class="triplist">${list.map(p => `<li><button type="button" data-act="ticket" data-id="${p.id}"><b>${esc(p.name)}</b><span>${p.day === null ? '想去清單' : `第 ${p.day + 1} 天`}</span></button></li>`).join('')}</ul>`);
};
const bookOnly = VIEWS.book;
VIEWS.book = t => {
  ensureRates();
  const list = t.tickets.filter(x => x.offers.length || x.bookingId);
  return bookOnly(t) + `<section><h2>門票比價</h2>${list.length ? `<ul class="wish">${list.map(tk => { const r = ranked(tk), top = r[0]; return `<li><button class="grow" data-act="ticket" data-id="${tk.placeId}"><b>${esc(tk.name)}</b><span>${tk.bookingId ? '已建立訂位' : '還沒買'}${top && top.rank ? `，${r.length > 1 ? 'CP 值最高' : '目前只有'}：${esc(top.o.site)} ${offerPrice(top)}` : ''}</span></button></li>`; }).join('')}</ul>` : '<p class="blank">挑一個景點，把各網站的票價填進來，就能比較哪個最划算。</p>'}
    <button class="btn wide" data-act="pickTicket">比較景點門票</button></section>`;
};
