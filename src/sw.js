// 讓網頁在沒有網路時也能打開：同網站的檔案第一次載入後就存進手機。
// AI 模型檔由 transformers.js 自己存在另一個快取（transformers-cache），這裡不重複存。
const VERSION = 'v17';
const SHELL = `shell-${VERSION}`;
const CORE = ['./', 'index.html', 'app.js', 'phrases.js', 'worker.js', 'manifest.webmanifest', 'icons/icon-180.png', 'icons/icon-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('shell-') && k !== SHELL) await caches.delete(k);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  // 模型檔：從 worker 預先存好的 transformers-cache 回應（不重複存），沒有才上網抓
  if (url.pathname.includes('/models/')) {
    // 模型清單要抓最新的（新版可能多了要下載的檔案），沒網路才用存著的
    if (url.pathname.endsWith('/manifest.json')) {
      e.respondWith(fetch(req, { cache: 'no-cache' }).catch(async () => (await caches.open('transformers-cache')).match(req.url, { ignoreSearch: true })));
      return;
    }
    e.respondWith((async () => {
      const c = await caches.open('transformers-cache');
      return (await c.match(req.url, { ignoreSearch: true })) || fetch(req);
    })());
    return;
  }
  e.respondWith((async () => {
    const cache = await caches.open(SHELL);
    const key = req.mode === 'navigate' ? 'index.html' : req;
    // 執行引擎檔很大且不會變：手機裡有就直接用
    if (url.pathname.includes('/ort/')) {
      const hit = await cache.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) cache.put(req, res.clone());
      return res;
    }
    // 有網路：先拿新版並更新快取；沒網路：用手機裡的
    try {
      const res = await fetch(req.url, { cache: 'no-cache' });
      if (res.ok) cache.put(key, res.clone());
      return res;
    } catch {
      const hit = await cache.match(key, { ignoreSearch: true });
      if (hit) return hit;
      throw new Error('offline and not cached');
    }
  })());
});
