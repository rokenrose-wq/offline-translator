// 讓網頁在沒有網路時也能打開：同網站的檔案第一次載入後就存進手機。
// AI 模型檔由 worker.js 自己存在另一個快取（transformers-cache）和 OPFS，這裡不重複存。
const VERSION = 'v38';
const SHELL = `shell-${VERSION}`;
// 執行引擎（ort/）也一起預先存好：模型下載完、還沒載入就斷網，之後離線也能啟動
const CORE = ['index.html', 'app.js', 'phrases.js', 'worker.js', 'manifest.webmanifest',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
  'ort/ort-wasm-simd-threaded.mjs', 'ort/ort-wasm-simd-threaded.wasm'];
const NET_TIMEOUT = 4000; // 網路很慢或「有連線但不通」時，最多等 4 秒就改用手機裡的版本

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('shell-') && k !== SHELL) await caches.delete(k);
    await self.clients.claim();
  })());
});

// 回應內容跟檔案類型對得上才存（連上需要登入的 Wi-Fi 時，會拿到登入網頁，不能把它存成 app.js）
function looksRight(path, res) {
  if (!res.ok) return false;
  const ct = res.headers.get('content-type') || '';
  if (/\.m?js$/.test(path)) return /javascript/i.test(ct);
  if (/\.wasm$/.test(path)) return /wasm|octet-stream/i.test(ct);
  if (/\.json$|\.webmanifest$/.test(path)) return /json|manifest/i.test(ct);
  if (/\.png$/.test(path)) return /image/i.test(ct);
  return /text\/html/i.test(ct); // 頁面
}
async function fetchWithTimeout(req, opts = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), NET_TIMEOUT);
  try { return await fetch(req, { ...opts, signal: ctl.signal }); } finally { clearTimeout(t); }
}
const notAvailable = () => new Response('離線中，而且手機裡沒有這個檔案', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } });

// 加上「跨來源隔離」標頭（GitHub Pages 不能自己設定），這樣背景程式才能用多執行緒，辨識比較快
function withCOI(res) {
  if (!res || res.status === 0 || res.type === 'opaque') return res;
  const h = new Headers(res.headers);
  h.set('Cross-Origin-Opener-Policy', 'same-origin');
  h.set('Cross-Origin-Embedder-Policy', 'require-corp');
  h.set('Cross-Origin-Resource-Policy', 'same-origin');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}
self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  const respondWith = e.respondWith.bind(e);
  e.respondWith = (p) => respondWith(Promise.resolve(p).then(withCOI));
  // 模型檔：從 worker 預先存好的 transformers-cache 回應（不重複存），沒有才上網抓
  if (url.pathname.includes('/models/')) {
    e.respondWith((async () => {
      const c = await caches.open('transformers-cache');
      // 模型清單要抓最新的（新版可能多了要下載的檔案），沒網路才用存著的
      if (url.pathname.endsWith('/manifest.json')) {
        try {
          const res = await fetchWithTimeout(req, { cache: 'no-cache' });
          if (looksRight(url.pathname, res)) return res;
        } catch {}
        return (await c.match(req.url, { ignoreSearch: true })) || notAvailable();
      }
      const hit = await c.match(req.url, { ignoreSearch: true });
      if (hit) return hit;
      try { return await fetch(req); } catch { return notAvailable(); }
    })());
    return;
  }
  e.respondWith((async () => {
    const cache = await caches.open(SHELL);
    const isPage = req.mode === 'navigate';
    const path = isPage ? 'index.html' : url.pathname;
    // 執行引擎檔很大且不會變：手機裡有就直接用
    if (url.pathname.includes('/ort/')) {
      const hit = await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;
      try {
        const res = await fetch(req);
        if (looksRight(path, res)) cache.put(req, res.clone()).catch(() => {});
        return res;
      } catch { return notAvailable(); }
    }
    // 有網路：先拿新版並更新快取（最多等 4 秒）；沒網路或太慢：用手機裡的
    try {
      const res = await fetchWithTimeout(req.url, { cache: 'no-cache' });
      if (looksRight(path, res)) { cache.put(isPage ? 'index.html' : req, res.clone()).catch(() => {}); return res; }
      throw new Error('bad response');
    } catch {
      return (await cache.match(isPage ? 'index.html' : req, { ignoreSearch: true })) || notAvailable();
    }
  })());
});
