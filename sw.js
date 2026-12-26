// 離線支援。App 檔案：直接用存好的版本，訊號差也能馬上打開；APP 版本號變了才整批下載新版，不會新舊混用。
// 在自己電腦上（localhost）則先拿最新的檔案，方便修改。
// 地圖：只保留看過的圖磚（OpenStreetMap 不允許大量預先下載）。
const APP = 'tp-app-v16', TILES = 'tp-tiles-v1', MAX_TILES = 500, WEEK = 7 * 864e5;
const FILES = ['./', 'index.html', 'css/style.css', 'js/data.js', 'js/phrases.js', 'js/core.js', 'js/services.js', 'js/store.js', 'js/app.js', 'js/tickets.js', 'js/google.js', 'js/transit.js', 'js/extra.js', 'icon.svg', 'icon.png', 'manifest.webmanifest', 'LICENSE.txt'];
const LIBS = ['https://unpkg.com/leaflet@1.9.4/dist/leaflet.css', 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'];

self.addEventListener('install', e => e.waitUntil((async () => {
  const c = await caches.open(APP);
  await c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })));
  await c.addAll(LIBS.map(u => new Request(u, { mode: 'cors' })));
  await self.skipWaiting();
})()));
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('tp-') && k !== APP && k !== TILES) await caches.delete(k);
  await self.clients.claim();
})()));

const DEV = ['localhost', '127.0.0.1'].includes(location.hostname);
async function appFile(req) {
  const c = await caches.open(APP), key = req.mode === 'navigate' && !/\.txt$/.test(new URL(req.url).pathname) ? new URL('index.html', self.registration.scope).href : req;
  const hit = !DEV && await c.match(key, { ignoreSearch: true });
  if (hit) return hit;
  const net = fetch(req, { cache: 'no-cache' }).then(async r => { if (r.ok) await c.put(key, r.clone()); return r; });
  net.catch(() => {});
  const slow = new Promise(r => setTimeout(r, 3000));
  try { const r = await Promise.race([net, slow]); if (r && r.ok) return r; } catch { /* 沒網路 */ }
  return (await c.match(key, { ignoreSearch: true })) || net;
}
async function lib(req) {
  const hit = await (await caches.open(APP)).match(req.url);
  return hit || fetch(req);
}
let puts = 0;
async function tile(req) {
  const c = await caches.open(TILES), hit = await c.match(req.url);
  if (hit && Date.now() - Date.parse(hit.headers.get('date') || 0) < WEEK) return hit;
  try {
    const r = await fetch(req);
    if (r.ok && r.type === 'cors') {
      await c.put(req.url, r.clone()).catch(() => {});
      if (++puts % 25 === 0) { const keys = await c.keys(); for (const k of keys.slice(0, Math.max(0, keys.length - MAX_TILES))) await c.delete(k); }
    }
    return r;
  } catch (err) { if (hit) return hit; throw err; }
}
self.addEventListener('fetch', e => {
  const { request: req } = e, url = new URL(req.url);
  if (req.method !== 'GET') return;
  if (url.origin === location.origin) e.respondWith(appFile(req));
  else if (LIBS.includes(req.url)) e.respondWith(lib(req));
  else if (url.hostname === 'tile.openstreetmap.org') e.respondWith(tile(req));
});
