// 背景執行緒：載入 AI 模型、語音辨識、翻譯。全部在手機上運算，不上傳任何內容。
import { pipeline, env } from '@huggingface/transformers';
import * as OpenCC from 'opencc-js/cn2t';
import * as OpenCCt2cn from 'opencc-js/t2cn';

// ONNX Runtime 的 wasm 檔改由本站提供（預設會去 CDN 抓，離線就會失敗）
const base = new URL('./ort/', self.location.href).href;
// 只用 CPU（wasm）運算，固定用一般版（asyncify 版是給 WebGPU 用的，大一倍、較耗記憶體）
env.backends.onnx.wasm.wasmPaths = {
  mjs: base + 'ort-wasm-simd-threaded.mjs',
  wasm: base + 'ort-wasm-simd-threaded.wasm',
};
// 不要讓程式庫把 wasm 再存一份到快取並常駐記憶體（sw.js 已經離線快取 ort/ 檔）
env.useWasmCache = false;
// 多執行緒：網頁「跨來源隔離」時（sw.js 幫忙加上 COOP/COEP 標頭）才能用，iPhone 有 6 個核心，辨識可快好幾倍
// 實測多執行緒快 2 倍，但記憶體多 700 MB 以上 → 只給語音辨識用，而且要使用者在設定打開（worker.js?t=3）
const WANT_T = Number(new URL(self.location.href).searchParams.get('t') || 1);
const THREADS = self.crossOriginIsolated && WANT_T > 1 ? Math.min(WANT_T, Math.max(1, (navigator.hardwareConcurrency || 4) - 1)) : 1;
env.backends.onnx.wasm.numThreads = THREADS;
// 所有模型都放在本網站的 models/ 資料夾（翻譯模型是裁剪成 6 種語言的瘦身版），不連其他網站
env.allowLocalModels = true;
env.allowRemoteModels = false;
env.localModelPath = new URL('./models/', self.location.href).pathname; // 要用路徑，不能用完整網址
env.useBrowserCache = true;
// ── 模型權重存放方式（iPhone 記憶體的關鍵）──
// 大型權重檔（*.onnx_data*）存在手機的「私有檔案區」(OPFS)，載入時直接一小塊一小塊讀給 AI 引擎，
// 不必整份先讀進記憶體再複製一次，記憶體高峰約少一半。手機不支援 OPFS 時才退回舊方式（網址＋快取）。
const isWeights = (f) => /\.onnx_data(_\d+)?$/.test(f);
const opfsName = (model, file) => `${model}__${file.replace(/^\//, '').replace(/\//g, '__')}`;
let opfsDir = null;
async function getOpfs() {
  if (opfsDir !== null) return opfsDir;
  try {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('models', { create: true });
    const t = await dir.getFileHandle('_probe', { create: true });
    const h = await t.createSyncAccessHandle(); h.close();
    opfsDir = dir;
  } catch (e) {
    opfsDir = false;
    post('log', { text: '手機不支援直接讀檔（OPFS），改用一般方式：' + (e?.message || e) });
    post('notice', { text: '這支手機目前不能用「省記憶體模式」（可能是無痕瀏覽或 iOS 版本較舊），載入翻譯模型時比較容易閃退。建議更新 iOS，並從主畫面圖示打開。' });
  }
  return opfsDir;
}
async function opfsSize(name) {
  try { return (await (await opfsDir.getFileHandle(name)).getFile()).size; } catch { return -1; }
}
// 把一個下載串流（或快取裡的舊檔）一邊收一邊寫進 OPFS，不在記憶體裡累積
async function opfsWrite(name, stream, onChunk) {
  if (!stream) throw new Error('模型檔沒有內容');
  const fh = await opfsDir.getFileHandle(name, { create: true });
  const h = await fh.createSyncAccessHandle();
  let ok = false;
  try {
    h.truncate(0);
    let at = 0;
    const reader = stream.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      let off = 0;
      while (off < value.byteLength) { // 規格允許一次沒寫完，要寫到完
        const n = h.write(value.subarray(off), { at: at + off });
        if (!n) throw new Error('寫入手機失敗');
        off += n;
      }
      at += value.byteLength;
      onChunk?.(value.byteLength);
    }
    h.flush();
    ok = true;
    return at;
  } finally {
    h.close();
    if (!ok) { try { await opfsDir.removeEntry(name); } catch {} } // 寫一半的檔案刪掉，不白佔空間
  }
}
// 給 AI 引擎的「假陣列」：引擎要哪一段，就從檔案同步讀那一段（每次只有一個權重大小的暫存）
let openHandles = [];
let scratch = null;
class LazyWeights extends Uint8Array {
  constructor(handle, size) { super(0); this._h = handle; this._size = size; }
  get byteLength() { return this._size; }
  get length() { return this._size; }
  subarray(start, end) {
    // 重複使用同一塊暫存區：AI 引擎拿到後會立刻複製進它自己的記憶體，不會留著用
    const len = end - start;
    if (!scratch || scratch.byteLength < len) scratch = new ArrayBuffer(Math.max(len, 8 << 20));
    const out = new Uint8Array(scratch, 0, len);
    let got = 0;
    while (got < out.length) {
      const n = this._h.read(out.subarray(got), { at: start + got });
      if (!n) throw new Error('權重檔讀取不完整');
      got += n;
    }
    return out;
  }
}
// 每個子模型（編碼器、解碼器）建好就關檔、釋放暫存（build-worker.mjs 修改的程式庫會呼叫）
globalThis.__afterSession = () => closeHandles();
function closeHandles() {
  scratch = null;
  for (const h of openHandles) { try { h.close(); } catch {} }
  openHandles = [];
}
globalThis.__externalData = async (model, file) => {
  const url = new URL(`./models/${model}/${file.replace(/^\//, '')}`, self.location.href).href;
  if (!opfsDir) return url;
  const name = opfsName(model, file);
  const fh = await opfsDir.getFileHandle(name);
  const h = await fh.createSyncAccessHandle();
  openHandles.push(h);
  return new LazyWeights(h, h.getSize());
};

const toTW = OpenCC.Converter({ from: 'cn', to: 'twp' });
// 翻譯模型對簡體中文的效果明顯較好：內部用簡體翻，畫面一律顯示台灣繁體
const toCN = OpenCCt2cn.Converter({ from: 'twp', to: 'cn' });

let asr = null;
let mt = null;
let mtModelId = null;
// 翻譯模型和辨識模型不同時放在記憶體裡（兩個加起來 iPhone 會撐不住）：
// 要辨識時先卸下翻譯模型，辨識完卸下辨識模型、再把翻譯模型載回來（從手機讀取約 2 秒）
async function ensureMt() {
  if (mt) return mt;
  try { mt = await pipeline('translation', mtModelId, { dtype: 'q8', device: asrDevice }); } finally { closeHandles(); }
  return mt;
}
let loadedKey = '';
let asrCur = null, asrDevice = 'wasm', asrLoading = null;
let asrMissing = new Set(); // 手機裡還沒有的辨識模型（離線時新版模型還沒下載）
const ASR_LABEL = { 'whisper-th-small': '泰文專用辨識模型', 'whisper-small': '語音辨識模型' };

// 離線 AI 語音辨識模型：需要時才載入，一次只放一個在記憶體（泰文用泰文專用模型，其他語言用通用模型）
async function ensureAsr(model) {
  if (asr && asrCur === model) return asr;
  if (asrLoading) { await asrLoading.catch(() => {}); if (asr && asrCur === model) return asr; }
  if (asrMissing.has(model)) throw fatal('missing-asr');
  asrLoading = (async () => {
    if (asr) { await asr.dispose?.(); asr = null; asrCur = null; }
    const p = await pipeline('automatic-speech-recognition', model, { dtype: 'q8', device: asrDevice });
    asr = p; asrCur = model;
    post('log', { text: `已載入${ASR_LABEL[model] || model}` });
    return p;
  })().finally(() => { asrLoading = null; closeHandles(); });
  return asrLoading;
}

function post(type, data = {}) {
  self.postMessage({ type, ...data });
}

// 清掉舊版從 Hugging Face 下載的模型（含先前在 iPhone 上會閃退的 900 MB 翻譯模型），釋放手機空間
async function cleanupOld() {
  try {
    const c = await caches.open('transformers-cache');
    for (const req of await c.keys()) {
      // 舊版的 Hugging Face 下載、以及不再使用的標準辨識模型（whisper-base）
      if (req.url.includes('huggingface.co') || req.url.includes('/models/whisper-base/')) await c.delete(req);
    }
  } catch {}
  try {
    const dir = await getOpfs();
    if (dir) for await (const name of dir.keys()) if (name.startsWith('whisper-base__')) await dir.removeEntry(name);
  } catch {}
}

// 自己逐一下載模型檔並存進 transformers.js 的快取（一次一個檔案）。
// 不用程式庫內建的進度回報：它會先對每個分段檔發請求卻不讀完，把連線塞住，導致下載卡死。
// 重試沒用的錯誤（檔案不存在、空間不足、離線）就直接停，不要一直重試
const fatal = (msg) => Object.assign(new Error(msg), { fatal: true });
function isFatal(e) {
  return e?.fatal || e?.message === 'missing-offline' || /quota|NoModificationAllowed|SecurityError|InvalidState/i.test(`${e?.name} ${e?.message}`);
}
// 下載一個檔案（不在這裡重試，由 withRetry 統一重試）
async function fetchFile(url) {
  const r = await fetch(url, { cache: 'no-store' });
  if (r.status === 404) throw fatal(`網站上找不到模型檔（404）`);
  if (!r.ok) throw new Error(`下載失敗（${r.status}）`);
  // 連上需要網頁登入的 Wi-Fi 時，會拿到登入頁（HTML）而不是模型檔
  if (/text\/html/i.test(r.headers.get('content-type') || '')) throw fatal('這個 Wi-Fi 需要先登入（拿到的是登入網頁），請先用 Safari 完成登入，或改用其他網路');
  return r;
}
// 網路不穩時自動重試（4G 常會斷一下），最多 4 次
async function withRetry(fn, tries = 4) {
  for (let i = 1; ; i++) {
    try { return await fn(); } catch (e) {
      if (i >= tries || isFatal(e)) throw e;
      post('stage', { text: `網路中斷，第 ${i} 次重試…` });
      await new Promise((ok) => setTimeout(ok, 2000 * i));
    }
  }
}

// optional：沒網路時可以缺的模型（例如新版才加的辨識模型）。缺的會放進 missing，翻譯照樣能用
async function prefetch(models, offline, optional = []) {
  const missing = new Set();
  // 「離線讀取」但其實有網路時，仍更新模型清單、補下載缺少的檔案（例如新版多加的設定檔）
  if (offline && navigator.onLine) offline = false;
  const cache = await caches.open('transformers-cache');
  const murl = new URL('./models/manifest.json', self.location.href).href;
  // 模型清單：有網路抓最新的，但先確認內容正確（避免存到 Wi-Fi 登入頁之類的東西），否則用手機裡存的
  const has = (j, m) => j[m] && typeof j[m] === 'object' && Object.keys(j[m]).length;
  const valid = (j) => j && models.every((m) => has(j, m) || (offline && optional.includes(m)));
  let manifest = null;
  if (!offline) {
    try {
      const r = await fetch(murl, { cache: 'no-cache' });
      if (r.ok) {
        const j = await r.clone().json();
        if (valid(j)) { manifest = j; await cache.put(murl, r); }
      }
    } catch {}
  }
  if (!manifest) {
    try { const j = await (await cache.match(murl))?.json(); if (valid(j)) manifest = j; } catch {}
  }
  if (!manifest) throw offline ? new Error('missing-offline') : fatal('找不到模型清單，請確認網路後再試');
  let list = [];
  for (const m of models) if (has(manifest, m)) for (const [f, size] of Object.entries(manifest[m])) list.push({ m, f, url: new URL(`./models/${m}/${f}`, self.location.href).href, size });
  const total = list.reduce((a, x) => a + x.size, 0);
  const opfs = await getOpfs();
  // 離線時先檢查：可缺的模型只要有一個檔案不在手機裡，就整個先跳過
  if (offline) {
    for (const m of optional) {
      if (!has(manifest, m)) { missing.add(m); continue; }
      for (const it of list.filter((x) => x.m === m)) {
        const ok = opfs && isWeights(it.f) ? (await opfsSize(opfsName(it.m, it.f))) === it.size || !!(await cache.match(it.url, { ignoreSearch: true })) : !!(await cache.match(it.url, { ignoreSearch: true }));
        if (!ok) { missing.add(m); break; }
      }
    }
    list = list.filter((x) => !missing.has(x.m));
  }
  let done = 0, fetched = false;
  // 下載前先看手機空間夠不夠（只是估計值，明顯不夠才擋）
  if (!offline) {
    try {
      let need = 0;
      for (const it of list) {
        if (opfs && isWeights(it.f)) { if (await opfsSize(opfsName(it.m, it.f)) !== it.size) need += it.size; }
        else if (!(await cache.match(it.url, { ignoreSearch: true }))) need += it.size;
      }
      const est = await navigator.storage.estimate();
      if (need && est.quota && est.quota - est.usage < need * 1.2) throw fatal(`quota：手機可用空間不足（還需要約 ${Math.ceil(need / 1e6)} MB）`);
    } catch (e) { if (e.fatal) throw e; }
  }
  for (const item of list) {
    if (opfs && isWeights(item.f)) {
      const name = opfsName(item.m, item.f);
      if (await opfsSize(name) === item.size) {
        await cache.delete(item.url); // 舊版存在快取的那份不再需要
        done += item.size; post('progress', { loaded: done, total }); continue;
      }
      // 舊版已經存在快取裡：直接搬到 OPFS，不必重新下載（離線也行）
      await withRetry(async () => {
        let src = await cache.match(item.url, { ignoreSearch: true });
        const fromCache = !!src;
        if (!src) {
          if (offline) throw new Error('missing-offline');
          fetched = true;
          src = await fetchFile(item.url);
        }
        let got = 0, last = 0;
        const n = await opfsWrite(name, src.body, (k) => {
          got += k; const now = performance.now();
          if (now - last > 200) { last = now; post('progress', { loaded: done + got, total }); }
        });
        if (n !== item.size) {
          await opfsDir.removeEntry(name).catch(() => {});
          // 快取裡那份大小本身就不對才刪（寫入失敗時保留，下次還能再搬）
          if (fromCache && Number(src.headers.get('content-length')) !== item.size) await cache.delete(item.url);
          throw new Error('模型檔不完整');
        }
      });
      await cache.delete(item.url);
      done += item.size; post('progress', { loaded: done, total });
      continue;
    }
    if (await cache.match(item.url, { ignoreSearch: true })) { done += item.size; post('progress', { loaded: done, total }); continue; }
    if (offline) throw new Error('missing-offline');
    fetched = true;
    await withRetry(async () => {
    const res = await fetchFile(item.url);
    let got = 0, last = 0;
    const counted = res.body.pipeThrough(new TransformStream({
      transform(chunk, ctl) {
        got += chunk.byteLength;
        const now = performance.now();
        if (now - last > 200) { last = now; post('progress', { loaded: done + got, total }); }
        ctl.enqueue(chunk);
      },
    }));
    await cache.put(item.url, new Response(counted, {
      headers: { 'content-type': item.f.endsWith('.json') ? 'application/json' : 'application/octet-stream', 'content-length': String(item.size) },
    }));
    });
    done += item.size;
    post('progress', { loaded: done, total });
  }
  return { fetched, missing: [...missing] };
}

async function load({ asrModels, mtModel, device, offline }) {
  const key = [mtModel, device].join('|');
  asrDevice = device;
  if (mt && key === loadedKey) {
    post('ready', { cached: true, asrMissing: [...asrMissing] });
    return;
  }
  const t0 = performance.now();
  await cleanupOld();
  try {
    if (asr) { await asr.dispose?.(); asr = null; asrCur = null; }
    if (mt) { await mt.dispose?.(); mt = null; }
    post('stage', { text: offline ? '從手機讀取模型…' : '下載模型中…' });
    const pf = await prefetch([mtModel, ...asrModels], offline, asrModels);
    const downloaded = pf.fetched;
    asrMissing = new Set(pf.missing);
    // 剛下載完：請主畫面重新啟動背景程式再載入，先釋放下載時佔用的記憶體（iPhone 記憶體很緊）
    if (downloaded) { post('prefetched'); return; }
    // 先載入最大的翻譯模型，再載入語音辨識（記憶體高峰較低）
    post('stage', { text: '載入翻譯模型（比較大，請稍候）…' });
    mtModelId = mtModel;
    await ensureMt();
    loadedKey = key;
    post('ready', { seconds: (performance.now() - t0) / 1000, asrMissing: [...asrMissing] });
  } catch (e) {
    asr = null; asrCur = null; mt = null; loadedKey = '';
    post('error', { where: 'load', message: `${e?.name === 'QuotaExceededError' ? 'quota：' : ''}${e?.message || e}`, offline, fatal: !!e?.fatal });
  }
}

function splitSentences(text) {
  const parts = text.match(/[^。！？!?；;\n]+[。！？!?；;]?/g) || [text];
  const out = [];
  for (let p of parts.map((x) => x.trim()).filter(Boolean)) {
    // 長句再從逗號拆開，避免模型翻到一半就停掉（漏掉後半句）
    const limit = /[\u3400-\u9fff\u0e00-\u0e7f]/.test(p) ? 30 : 60;
    if (p.length > limit) {
      const clauses = p.match(/[^，,、]+[，,、]?/g) || [p];
      let buf = '';
      for (const c of clauses) {
        if (buf && (buf + c).length > limit) { out.push(buf.trim()); buf = ''; }
        buf += c;
      }
      if (buf.trim()) out.push(buf.trim());
    } else out.push(p);
  }
  return out;
}

const NLLB = (code) => (code === 'zho_Hant' ? 'zho_Hans' : code);

function tidyChinese(t) {
  return t.replace(/,\s*/g, '，').replace(/\.(?=\s|$)/g, '。').replace(/\?/g, '？').replace(/!/g, '！')
    .replace(/(?<!\d):(?!\d)\s*/g, '：').replace(/;\s*/g, '；').replace(/\s+(?=[\u3400-\u9fff])/g, '');
}

// 翻譯模型一次只做一件事（回譯和下一句翻譯排隊，不同時跑）
let mtQueue = Promise.resolve();
function translate(text, src, tgt) {
  const job = mtQueue.then(() => translateNow(text, src, tgt));
  mtQueue = job.catch(() => {});
  return job;
}
async function translateNow(text, src, tgt) {
  await ensureMt();
  const input = src === 'zho_Hant' ? toCN(text) : text;
  const out = [];
  for (const s of splitSentences(input)) {
    const r = await mt(s, { src_lang: NLLB(src), tgt_lang: NLLB(tgt), max_new_tokens: 200 });
    out.push(r[0].translation_text.trim());
  }
  const cjk = tgt.startsWith('zho');
  let joined = out.join(cjk ? '' : ' ');
  if (tgt === 'zho_Hant') joined = toTW(tidyChinese(joined));
  return joined;
}

async function run({ id, audio, text, from, to, asrOnly, asrModel }) {
  try {
    const t0 = performance.now();
    let heard = text;
    if (audio) {
      // 排進翻譯的佇列：確保辨識時沒有翻譯在跑（翻譯模型會被暫時卸下）
      const job = mtQueue.then(async () => {
        if (asrMissing.has(asrModel)) throw fatal('missing-asr');
        if (mt) { await mt.dispose?.(); mt = null; }
        post('stage', { id, text: `載入${ASR_LABEL[asrModel] || '語音辨識模型'}…` });
        await ensureAsr(asrModel);
        post('stage', { id, text: '辨識語音中（較大的模型比較慢，請稍候）…' });
        try {
          const r = await asr(audio, { language: from.whisper, task: 'transcribe', chunk_length_s: 30, stride_length_s: 5 });
          return (r.text || '').trim();
        } finally {
          await asr.dispose?.(); asr = null; asrCur = null; // 卸下辨識模型，讓出記憶體給翻譯模型
          if (!asrOnly) post('stage', { id, text: '載入翻譯模型…' });
        }
      });
      mtQueue = job.catch(() => {});
      heard = await job;
    }
    if (from.nllb === 'zho_Hant') heard = toTW(heard);
    const t1 = performance.now();
    if (!heard) {
      post('result', { id, heard: '', translated: '', asrSec: (t1 - t0) / 1000, mtSec: 0 });
      return;
    }
    if (asrOnly) { post('result', { id, heard, translated: '', asrSec: (t1 - t0) / 1000, mtSec: 0 }); return; }
    post('heard', { id, heard });
    post('stage', { id, text: '翻譯中…' });
    const translated = await translate(heard, from.nllb, to.nllb);
    const t2 = performance.now();
    post('result', { id, heard, translated, asrSec: (t1 - t0) / 1000, mtSec: (t2 - t1) / 1000 });
  } catch (e) {
    post('error', { id, where: 'run', message: String(e?.message || e) });
  }
}

// 只做一次語音辨識的背景程式（主畫面另外開一個乾淨的背景程式來跑，跑完就關掉，記憶體完全釋放）
async function asrOnce({ id, audio, from, model }) {
  try {
    const t0 = performance.now();
    await getOpfs();
    post('stage', { id, text: `載入${ASR_LABEL[model] || '語音辨識模型'}…` });
    await ensureAsr(model);
    const t1 = performance.now();
    post('stage', { id, text: '辨識語音中…' });
    const r = await asr(audio, { language: from.whisper, task: 'transcribe', chunk_length_s: 30, stride_length_s: 5 });
    let text = (r.text || '').trim();
    if (from.nllb === 'zho_Hant') text = toTW(text);
    const t2 = performance.now();
    post('log', { text: `離線 AI 辨識耗時：載入模型 ${((t1 - t0) / 1000).toFixed(1)} 秒、辨識 ${((t2 - t1) / 1000).toFixed(1)} 秒（${THREADS} 執行緒）` });
    post('asrDone', { id, text, sec: (t2 - t0) / 1000 });
  } catch (e) {
    post('asrDone', { id, error: String(e?.message || e) });
  }
}

// 對方開始說話時先載入辨識模型（說完就能直接辨識）
async function asrLoad({ model }) {
  try {
    const t0 = performance.now();
    await getOpfs();
    await ensureAsr(model);
    post('asrLoaded', { model, sec: (performance.now() - t0) / 1000 });
  } catch (e) { post('asrLoaded', { model, error: String(e?.message || e) }); }
}
self.onmessage = (ev) => {
  const m = ev.data;
  if (m.type === 'asrLoad') asrLoad(m);
  else if (m.type === 'load') load(m);
  else if (m.type === 'run') run(m);
  else if (m.type === 'back') {
    // 回譯：把翻譯結果再翻回說話者的語言，讓說話的人自己檢查意思有沒有跑掉
    const t0 = performance.now();
    translate(m.text, m.src, m.tgt)
      .then((back) => post('back', { id: m.id, back, sec: (performance.now() - t0) / 1000 }))
      .catch((e) => post('back', { id: m.id, back: '', error: String(e?.message || e) }));
  }
  else if (m.type === 'asrOnce') asrOnce(m);
  else if (m.type === 'loadAsr') ensureAsr(m.model).catch((e) => post('error', { where: 'asr', message: String(e?.message || e) }));
};
