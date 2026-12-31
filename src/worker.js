// 背景執行緒：載入 AI 模型、語音辨識、翻譯。全部在手機上運算，不上傳任何內容。
import { pipeline, env } from '@huggingface/transformers';
import * as OpenCC from 'opencc-js/cn2t';
import * as OpenCCt2cn from 'opencc-js/t2cn';

// ONNX Runtime 的 wasm 檔改由本站提供（預設會去 CDN 抓，離線就會失敗）
const base = new URL('./ort/', self.location.href).href;
const useAsyncify = !!self.navigator?.gpu;
const suffix = useAsyncify ? '.asyncify' : '';
env.backends.onnx.wasm.wasmPaths = {
  mjs: base + `ort-wasm-simd-threaded${suffix}.mjs`,
  wasm: base + `ort-wasm-simd-threaded${suffix}.wasm`,
};
// 所有模型都放在本網站的 models/ 資料夾（翻譯模型是裁剪成 6 種語言的瘦身版），不連其他網站
env.allowLocalModels = true;
env.allowRemoteModels = false;
env.localModelPath = new URL('./models/', self.location.href).pathname; // 要用路徑，不能用完整網址
env.useBrowserCache = true;

const toTW = OpenCC.Converter({ from: 'cn', to: 'twp' });
// 翻譯模型對簡體中文的效果明顯較好：內部用簡體翻，畫面一律顯示台灣繁體
const toCN = OpenCCt2cn.Converter({ from: 'twp', to: 'cn' });

let asr = null;
let mt = null;
let loadedKey = '';

function post(type, data = {}) {
  self.postMessage({ type, ...data });
}

// 清掉舊版從 Hugging Face 下載的模型（含先前在 iPhone 上會閃退的 900 MB 翻譯模型），釋放手機空間
async function cleanupOld() {
  try {
    const c = await caches.open('transformers-cache');
    for (const req of await c.keys()) {
      if (req.url.includes('huggingface.co')) await c.delete(req);
    }
  } catch {}
}

async function load({ asrModel, mtModel, device, offline }) {
  const key = [asrModel, mtModel, device].join('|');
  if (asr && mt && key === loadedKey) {
    post('ready', { cached: true });
    return;
  }
  // 已下載過的檔案會先從手機快取讀取（transformers.js 預設快取優先）

  const progress = (p) => {
    if (p.status === 'progress' || p.status === 'done' || p.status === 'initiate') {
      post('progress', { file: `${p.name}/${p.file}`, loaded: p.loaded || 0, total: p.total || 0, status: p.status });
    }
  };

  const t0 = performance.now();
  await cleanupOld();
  try {
    if (asr) { await asr.dispose?.(); asr = null; }
    if (mt) { await mt.dispose?.(); mt = null; }
    post('stage', { text: '載入語音辨識模型…' });
    asr = await pipeline('automatic-speech-recognition', asrModel, {
      dtype: 'q8', device, progress_callback: progress,
    });
    post('stage', { text: '載入翻譯模型（比較大，請稍候）…' });
    mt = await pipeline('translation', mtModel, {
      dtype: 'q8', device, progress_callback: progress,
    });
    loadedKey = key;
    post('ready', { seconds: (performance.now() - t0) / 1000 });
  } catch (e) {
    asr = null; mt = null; loadedKey = '';
    post('error', { where: 'load', message: String(e?.message || e), offline });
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
    .replace(/:\s*/g, '：').replace(/;\s*/g, '；').replace(/\s+(?=[\u3400-\u9fff])/g, '');
}

async function translate(text, src, tgt) {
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

async function run({ id, audio, text, from, to }) {
  try {
    const t0 = performance.now();
    let heard = text;
    if (audio) {
      post('stage', { id, text: '辨識語音中…' });
      const r = await asr(audio, {
        language: from.whisper, task: 'transcribe',
        chunk_length_s: 30, stride_length_s: 5,
      });
      heard = (r.text || '').trim();
    }
    if (from.nllb === 'zho_Hant') heard = toTW(heard);
    const t1 = performance.now();
    if (!heard) {
      post('result', { id, heard: '', translated: '', asrSec: (t1 - t0) / 1000, mtSec: 0 });
      return;
    }
    post('heard', { id, heard });
    post('stage', { id, text: '翻譯中…' });
    const translated = await translate(heard, from.nllb, to.nllb);
    const t2 = performance.now();
    post('result', { id, heard, translated, asrSec: (t1 - t0) / 1000, mtSec: (t2 - t1) / 1000 });
  } catch (e) {
    post('error', { id, where: 'run', message: String(e?.message || e) });
  }
}

self.onmessage = (ev) => {
  const m = ev.data;
  if (m.type === 'load') load(m);
  else if (m.type === 'run') run(m);
};
