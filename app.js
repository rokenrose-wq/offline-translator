// 畫面與錄音。AI 運算在 worker.js（背景執行緒）裡。
import { DEFAULT_PHRASES, NEEDS_REVIEW, CORRECTED, OFFICIAL } from './phrases.js';
const ZH = { key: 'zh', label: '中文', whisper: 'chinese', nllb: 'zho_Hant', tts: 'zh-TW' };
const LANGS = {
  vi: { key: 'vi', label: '越南文', whisper: 'vietnamese', nllb: 'vie_Latn', tts: 'vi-VN', native: 'Nói tiếng Việt', ask: 'Đây có đúng là điều bạn nói không?', yes: 'Đúng', no: 'Nói lại', edit: 'Có thể sửa chữ sai', back: 'Dịch ngược lại để kiểm tra', kb: 'Bấm 🎤 trên bàn phím để nói' },
  th: { key: 'th', label: '泰文', whisper: 'thai', nllb: 'tha_Thai', tts: 'th-TH', native: 'พูดภาษาไทย', ask: 'นี่คือสิ่งที่คุณพูดใช่ไหม?', yes: 'ถูกต้อง', no: 'พูดใหม่', edit: 'แก้ไขคำที่ผิดได้', back: 'แปลกลับเพื่อตรวจสอบ', kb: 'กด 🎤 บนแป้นพิมพ์เพื่อพูด' },
  id: { key: 'id', label: '印尼文', whisper: 'indonesian', nllb: 'ind_Latn', tts: 'id-ID', native: 'Bicara bahasa Indonesia', ask: 'Apakah ini yang Anda katakan?', yes: 'Benar', no: 'Ulangi', edit: 'Kata yang salah bisa diperbaiki', back: 'Terjemahan balik untuk dicek', kb: 'Tekan 🎤 di keyboard untuk bicara' },
  en: { key: 'en', label: '英文', whisper: 'english', nllb: 'eng_Latn', tts: 'en-US', native: 'Speak English', ask: 'Is this what you said?', yes: 'Correct', no: 'Say again', edit: 'You can fix any wrong words', back: 'Translated back to check', kb: 'Tap 🎤 on the keyboard to speak' },
  tl: { key: 'tl', label: '菲律賓文', whisper: 'tagalog', nllb: 'tgl_Latn', tts: 'fil-PH', native: 'Magsalita sa Filipino', ask: 'Ito ba ang sinabi mo?', yes: 'Tama', no: 'Ulitin', edit: 'Puwedeng itama ang maling salita', back: 'Isinalin pabalik para masuri', kb: 'Pindutin ang 🎤 sa keyboard para magsalita' },
};
const MT_MODEL = 'nllb-6lang';
// 離線 AI 語音辨識：泰文用泰文專用模型（錯字率 58% → 7%），其他語言用通用的較大模型
const ASR_MODELS = ['whisper-small', 'whisper-th-small'];
const asrFor = (lang) => (lang.key === 'th' ? 'whisper-th-small' : 'whisper-small');
const READY_KEY = 'ready:v3|' + ASR_MODELS.join('+') + '|' + MT_MODEL;
const anyReady = () => Object.keys(localStorage).some((k) => k.startsWith('ready:'));
const MAX_SEC = 30;

const $ = (id) => document.getElementById(id);
const els = {
  net: $('net'), lang: $('lang'), setup: $('setup'), btnLoad: $('btnLoad'), loadBox: $('loadBox'),
  bar: $('bar'), loadText: $('loadText'), setupMsg: $('setupMsg'), convo: $('convo'), main: $('main'),
  status: $('status'), btnMe: $('btnMe'), btnThem: $('btnThem'), themLabel: $('themLabel'),
  themNative: $('themNative'), typeIn: $('typeIn'), btnType: $('btnType'), optConfirm: $('optConfirm'), btnExport: $('btnExport'), exp: $('exp'), btnClear: $('btnClear'), optAutoClear: $('optAutoClear'), btnPhrases: $('btnPhrases'), phr: $('phr'), phrList: $('phrList'), phrEdit: $('phrEdit'), optBack: $('optBack'), optConfirmThem: $('optConfirmThem'), confirmThem: $('confirmThem'), ctAsk: $('ctAsk'), ctAskZh: $('ctAskZh'), ctText: $('ctText'), ctEdit: $('ctEdit'), ctYes: $('ctYes'), ctNo: $('ctNo'), dlg: $('dlg'),
  report: $('report'), storage: $('storage'), curModel: $('curModel'),
  optSpeak: $('optSpeak'), optRate: $('optRate'), optRec: $('optRec'), optFastAsr: $('optFastAsr'), optAudioSession: $('optAudioSession'), optSpeakZh: $('optSpeakZh'), optKeepMic: $('optKeepMic'), live: $('live'), liveH: $('liveH'), liveT: $('liveT'), recMode: $('recMode'), optMicWatch: $('optMicWatch'), optKbMe: $('optKbMe'), optHold: $('optHold'),
};

const state = {
  ready: false, busy: false, backPending: new Map(), recording: null, other: LANGS[localStorage.getItem('lang') || 'vi'] || LANGS.vi,
  asrMissing: [],
  log: [], loadSec: null, seq: 0, pending: new Map(),
  builtinEmpty: {},
  builtinBroken: {}, // 這次開啟期間，iPhone 內建辨識無法使用的語言
};

// ---------- 語音辨識方式 ----------
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
// 我說中文：用鍵盤聽寫（iPhone 系統聽寫比網頁辨識穩定，注音鍵盤就能用，離線也行）。
// 對方說外語：iPhone 內建辨識為主、離線 AI 為輔（不用安裝各國鍵盤，也不用把手機交給對方打字）
// 實測（2027-01，v36 起）：修好麥克風卡住後，iPhone 內建辨識穩定且準很多 → 對方說話預設用 iPhone 內建，離線 AI 當備用
els.optRec.value = ({ builtin: 'builtin', ai: 'ai' })[localStorage.getItem('rec3')] || (SR ? 'builtin' : 'ai');
els.optKbMe.checked = localStorage.getItem('kbMe') !== '0';
els.optFastAsr.checked = localStorage.getItem('fastAsr') === '1';
if (localStorage.getItem('fastAsrRunning')) { // 上次多執行緒辨識到一半當掉：自動關掉
  localStorage.removeItem('fastAsrRunning'); localStorage.setItem('fastAsr', '0'); els.optFastAsr.checked = false;
  setTimeout(() => { log('上次「加速辨識」時 App 當掉了，已自動關閉'); setStatus('上次「加速辨識」時記憶體不夠、App 當掉了，已自動關掉這個選項'); }, 1500);
}
els.optFastAsr.onchange = () => { localStorage.setItem('fastAsr', els.optFastAsr.checked ? '1' : '0'); log(`加速辨識（多執行緒）：${els.optFastAsr.checked ? '開' : '關'}`); };
els.optSpeakZh.checked = localStorage.getItem('speakZh') === '1';
els.optSpeakZh.onchange = () => { localStorage.setItem('speakZh', els.optSpeakZh.checked ? '1' : '0'); log(`對方說完念中文翻譯：${els.optSpeakZh.checked ? '開' : '關'}`); };
// 麥克風監看預設關：iPhone 內建辨識在聽的時候，iOS 會把網頁自己開的麥克風靜音（讀到 0），
// 會誤判成「麥克風壞了」而把正在聽的辨識中止（實測 2027-01）
els.optMicWatch.checked = localStorage.getItem('micWatch2') === '1';
els.optKeepMic.checked = localStorage.getItem('keepMic') !== '0'; // 預設開（實測 2027-01：跟 iPhone 內建辨識一起用最穩）
// iOS 17+ 的 navigator.audioSession：指定成「播放＋錄音」模式，
// 念翻譯時 iPhone 就不會把音訊切成「只播放」（推測這就是麥克風被鎖住、一直收到 0 的原因）
els.optAudioSession.checked = localStorage.getItem('audioSession') !== '0';
function applyAudioSession(why) {
  const as = navigator.audioSession;
  if (!as) return;
  const want = els.optAudioSession.checked ? 'play-and-record' : 'auto';
  try {
    if (as.type !== want) { as.type = want; log(`音訊模式設為 ${as.type}（${why}）`); }
  } catch (e) { log('音訊模式無法設定：' + (e?.message || e)); }
}
els.optAudioSession.onchange = () => { localStorage.setItem('audioSession', els.optAudioSession.checked ? '1' : '0'); applyAudioSession('切換設定'); };
applyAudioSession('啟動');
els.optKeepMic.onchange = () => {
  localStorage.setItem('keepMic', els.optKeepMic.checked ? '1' : '0');
  log(`麥克風一直開著：${els.optKeepMic.checked ? '開' : '關'}`);
  if (els.optKeepMic.checked) ensureKeepMic(); else stopKeepMic();
};
els.optMicWatch.onchange = () => { localStorage.setItem('micWatch2', els.optMicWatch.checked ? '1' : '0'); log(`麥克風監看：${els.optMicWatch.checked ? '開' : '關'}`); };
els.optKbMe.onchange = () => { localStorage.setItem('kbMe', els.optKbMe.checked ? '1' : '0'); endKb(); };
els.optConfirm.checked = localStorage.getItem('confirm') !== '0';
els.optConfirm.onchange = () => localStorage.setItem('confirm', els.optConfirm.checked ? '1' : '0');
els.optConfirmThem.checked = localStorage.getItem('confirmThem') !== '0';
els.optBack.checked = localStorage.getItem('back') !== '0';
els.optBack.onchange = () => localStorage.setItem('back', els.optBack.checked ? '1' : '0');
els.optConfirmThem.onchange = () => localStorage.setItem('confirmThem', els.optConfirmThem.checked ? '1' : '0');
const REC_LABEL = { keyboard: '鍵盤聽寫', builtin: 'iPhone 內建', ai: '離線 AI' };
if (!SR) { els.optRec.value = 'ai'; els.optRec.querySelector('[value=builtin]').disabled = true; }
els.optHold.checked = localStorage.getItem('hold') !== '0';
els.optHold.onchange = () => localStorage.setItem('hold', els.optHold.checked ? '1' : '0');
els.optRec.onchange = () => {
  localStorage.setItem('rec3', els.optRec.value); state.builtinBroken = {};
  endKb();
  log(`手動切換辨識方式：${REC_LABEL[els.optRec.value]}`);
};

// 測試紀錄。含對話內容的（logS）另外標記：清除對話時一定刪掉，測試報告預設也不放
function log(line, sensitive = false) {
  const t = new Date().toLocaleTimeString('zh-TW', { hour12: false });
  state.log.push({ text: `[${t}] ${line}`, sensitive });
  if (state.log.length > 200) state.log.shift();
}
const logS = (line) => log(line, true);

// ---------- 語言選單 ----------
for (const l of Object.values(LANGS)) {
  const o = document.createElement('option');
  o.value = l.key; o.textContent = l.label;
  els.lang.appendChild(o);
}
els.lang.value = state.other.key;
els.lang.onchange = () => {
  state.other = LANGS[els.lang.value];
  endKb();
  localStorage.setItem('lang', state.other.key);
  updateLangUI();
};
// 主畫面的「對方收音」切換鍵：iPhone 內建收不到音時，一按就改用離線 AI（不用進設定）
function updateRecMode() {
  const eff = els.optRec.value === 'builtin' && SR && !state.builtinBroken[state.other.key] ? 'builtin' : 'ai';
  els.recMode.querySelectorAll('button').forEach((b) => {
    b.classList.toggle('on', b.dataset.m === eff);
    b.disabled = (b.dataset.m === 'builtin' && !SR) || !!state.recording;
  });
}
els.recMode.onclick = (e) => {
  const m = e.target.closest('button')?.dataset.m;
  if (!m || state.recording) return;
  els.optRec.value = m;
  els.optRec.onchange();
  updateRecMode();
  setStatus(m === 'ai' ? `已改用離線 AI 收音：請對方按「對方說${state.other.label}」再說一次（說完約等 10 秒出現翻譯）` : '已改用 iPhone 內建收音');
};
function updateLangUI() {
  updateRecMode();
  els.themLabel.textContent = `對方說${state.other.label}`;
  els.themNative.textContent = state.other.native;
  els.typeIn.placeholder = `打字翻譯（中文或${state.other.label}）`;
}
updateLangUI();
if (!(matchMedia('(display-mode: standalone)').matches || navigator.standalone)) $('notStandalone').hidden = false;

// ---------- 網路狀態 ----------
function updateNet() {
  const on = navigator.onLine;
  els.net.textContent = on ? '有網路' : '離線中';
  els.net.className = 'pill ' + (on ? '' : 'off');
  if (state.ready) { els.net.textContent += '・可離線'; els.net.classList.add('ok'); }
}
addEventListener('online', updateNet);
addEventListener('offline', updateNet);
updateNet();

// ---------- Service Worker（讓網頁離線也打得開） ----------
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch((e) => log('SW 註冊失敗：' + e));
}

// ---------- 背景 AI 執行緒 ----------
let worker = null;
let lastLoadArgs = null;
// ---------- 離線 AI 辨識：錄音時先在背景載入辨識模型 ----------
// 翻譯模型和辨識模型不能同時在記憶體裡（iPhone 撐不住），所以開始錄音時就先關翻譯、載入辨識，
// 說完馬上辨識；辨識完再把翻譯模型載回來
const asrWorkerUrl = () => (els.optFastAsr.checked && self.crossOriginIsolated ? 'worker.js?t=3' : 'worker.js');
function prewarmAsr(lang) {
  const model = asrFor(lang);
  if (state.asrMissing.includes(model) || state.asrW) return;
  const a = { model, w: null, loaded: null, cancelled: false };
  state.asrW = a;
  a.loaded = (async () => {
    for (let i = 0; i < 150 && state.backPending.size; i++) await new Promise((ok) => setTimeout(ok, 100));
    if (a.cancelled) return false;
    state.backPending.clear();
    worker?.terminate(); worker = null;
    a.w = new Worker(asrWorkerUrl(), { type: 'module' });
    return await new Promise((ok) => {
      a.w.onmessage = (ev) => {
        const m = ev.data;
        if (m.type === 'log') log(m.text);
        else if (m.type === 'asrLoaded') { if (m.error) log('預先載入辨識模型失敗：' + m.error); else log(`錄音時預先載入辨識模型 ${m.sec.toFixed(1)} 秒`); ok(!m.error); }
      };
      a.w.onerror = () => ok(false);
      a.w.postMessage({ type: 'asrLoad', model });
    });
  })();
}
// 錄音取消了（沒聲音、太短、離開 App）：關掉辨識程式，把翻譯模型載回來
function discardAsr() {
  const a = state.asrW;
  if (!a) return;
  state.asrW = null; a.cancelled = true;
  a.loaded.then(() => { a.w?.terminate(); if (!worker) reloadMt(); });
}
function reloadMt() {
  const tMt = performance.now();
  startWorker();
  state.mtReload = new Promise((ok, no) => { state.silent = { ok, fail: no }; worker.postMessage({ type: 'load', ...lastLoadArgs, offline: true }); })
    .then(() => log(`翻譯模型重新載入 ${((performance.now() - tMt) / 1000).toFixed(1)} 秒`))
    .finally(() => { state.mtReload = null; });
  state.mtReload.catch(() => {});
  return state.mtReload;
}
function startWorker() {
  if (worker) worker.terminate();
  worker = new Worker('worker.js', { type: 'module' });
  worker.onmessage = onWorkerMessage;
  worker.onerror = onWorkerError;
}

function onWorkerMessage(ev) {
  const m = ev.data;
  if (m.type === 'progress') {
    if (m.total) {
      const pct = Math.min(100, (m.loaded / m.total) * 100);
      els.bar.style.width = pct.toFixed(1) + '%';
      els.loadText.textContent = `${(m.loaded / 1e6).toFixed(0)} / ${(m.total / 1e6).toFixed(0)} MB（${pct.toFixed(0)}%）`;
    }
  } else if (m.type === 'back') {
    onBack(m);
  } else if (m.type === 'log') {
    log(m.text);
  } else if (m.type === 'notice') {
    if (!els.setup.hidden) showSetupMsg('warn', m.text); else setStatus(m.text);
  } else if (m.type === 'stage') {
    if (m.id != null) setStatus(m.text); else els.loadText.textContent = m.text;
  } else if (state.silent && (m.type === 'prefetched' || m.type === 'ready' || (m.type === 'error' && m.where === 'load'))) {
    // 離線 AI 辨識完、在背景重新載入翻譯模型（不動畫面）
    if (m.type === 'prefetched') { startWorker(); worker.postMessage({ type: 'load', ...lastLoadArgs, offline: true }); return; }
    const done = state.silent; state.silent = null;
    if (m.type === 'ready') done.ok(); else done.fail(new Error(m.message));
  } else if (m.type === 'prefetched') {
    // 下載完成：重新啟動背景程式，從手機快取載入（釋放下載時用掉的記憶體）
    // 最多自動重啟 2 次，避免檔案一直對不上時無限重啟
    state.prefetchRestarts = (state.prefetchRestarts || 0) + 1;
    if (state.prefetchRestarts > 2) {
      log('下載後重新載入次數過多，停止自動重試');
      localStorage.removeItem('loading');
      els.btnLoad.disabled = false;
      showSetupMsg('err', '模型檔一直無法正確存進手機。請確認手機空間足夠，再按一次「下載並載入模型」；還是不行的話，請到設定按「重新下載模型」。');
      return;
    }
    log('模型下載完成，重新啟動背景程式後載入');
    startWorker();
    startLoad(true);
  } else if (m.type === 'ready') {
    onReady(m);
  } else if (m.type === 'heard') {
    const p = state.pending.get(m.id);
    if (p) p.bubble.querySelector('.src').textContent = m.heard;
  } else if (m.type === 'result') {
    onResult(m);
  } else if (m.type === 'error') {
    onError(m);
  }
}
function onWorkerError(e) {
  log('背景執行緒錯誤：' + (e.message || e));
  const msg = '程式發生錯誤，可能是手機記憶體不足。請關掉其他 App 後，把本 App 完全關掉再打開。';
  // 對話畫面時 setup 區塊是隱藏的，要用狀態列提示，並解開卡住的按鈕
  for (const p of state.pending.values()) p.bubble.querySelector('.dst').textContent = '（處理失敗，請再試一次）';
  state.pending.clear(); state.backPending.clear();
  state.busy = false;
  setButtons();
  setStatus(msg);
  if (!els.setup.hidden) { showSetupMsg('err', msg); els.btnLoad.disabled = false; localStorage.removeItem('loading'); }
}
startWorker();

// 下載／載入模型時不讓螢幕自動關閉（螢幕一關，iPhone 會暫停網頁，下載就停了）
let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && !wakeLock && navigator.wakeLock && !document.hidden) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch (e) { log('無法保持螢幕開啟：' + (e?.message || e)); }
}
function startLoad(offline) {
  state.loadingNow = true; state.loadFailedNet = false;
  keepAwake(true);
  // 離線 AI 辨識模型不先載入：要辨識時才和翻譯模型輪流使用（兩個同時在記憶體裡 iPhone 撐不住）
  lastLoadArgs = { asrModels: ASR_MODELS, mtModel: MT_MODEL, device: 'wasm', offline };
  els.btnLoad.disabled = true;
  els.loadBox.hidden = false;
  els.setupMsg.innerHTML = '';
  els.loadText.textContent = offline ? '從手機讀取模型…' : '準備下載…';
  log(`開始載入 ${MT_MODEL}（${offline ? '離線讀取' : '可下載'}）`);
  state.loadStart = performance.now();
  localStorage.setItem('loading', '1');
  worker.postMessage({ type: 'load', ...lastLoadArgs });
}

els.btnLoad.onclick = () => {
  if (!navigator.onLine && !readyFlag()) {
    showSetupMsg('warn', '目前沒有網路。第一次一定要在有網路的地方下載模型。');
    return;
  }
  startLoad(!!readyFlag());
};

// 下載過（含舊版）就先從手機讀取；有網路時會順便補下載新版的模型
function readyFlag() { return anyReady(); }

async function onReady(m) {
  state.ready = true;
  state.loadingNow = false; keepAwake(false);
  state.prefetchRestarts = 0;
  localStorage.removeItem('loading');
  state.loadSec = m.seconds;
  state.asrMissing = m.asrMissing || [];
  localStorage.setItem(state.asrMissing.length ? 'ready:mt|' + MT_MODEL : READY_KEY, '1');
  log(`模型就緒，耗時 ${m.seconds?.toFixed(1)} 秒${state.asrMissing.length ? `（還沒下載：${state.asrMissing.join('、')}）` : ''}`);
  els.setup.hidden = true;
  [els.btnMe, els.btnThem, els.btnType, els.btnPhrases].forEach((b) => (b.disabled = false));
  setStatus(state.asrMissing.length
    ? '可以使用了。但新版的離線語音辨識模型還沒下載（約 540 MB），請在有 Wi-Fi 時打開本 App 一次；在那之前沒網路時請用 iPhone 內建辨識或打字'
    : '準備好了，點下方按鈕開始說話');
  updateNet();
  if (!els.convo.children.length) showEmpty();
  try { await navigator.storage?.persist?.(); } catch {}
}

function onError(m) {
  log(`錯誤(${m.where})：${m.message}`);
  if (m.where === 'load') { state.loadingNow = false; keepAwake(false); state.loadFailedNet = /load failed|failed to fetch|network|下載失敗|不完整|abort/i.test(m.message); }
  if (m.where === 'load') localStorage.removeItem('loading');
  if (m.where === 'load') {
    const oom = /memory|alloc|out of|RangeError/i.test(m.message);
    const quota = /quota/i.test(m.message);
    // 只有「缺檔」才自動改成重新下載；記憶體不足、空間不足等，重下載也沒用
    if (m.offline && navigator.onLine && !oom && !quota && !m.fatal && !state.retriedOnline) {
      state.retriedOnline = true;
      log('離線讀取失敗，改為重新下載');
      startLoad(false);
      return;
    }
    state.retriedOnline = false;
    els.btnLoad.disabled = false;
    showSetupMsg('err', oom
      ? '手機記憶體不足，模型載入失敗。請關掉其他 App 後再試；若還是不行，代表網頁版跑不動，需要改用其他做法。'
      : quota ? `手機儲存空間不足。請清出至少 1.5 GB 空間後再試。（${m.message.replace(/^quota：/, '')}）`
      : m.fatal ? m.message
      : (navigator.onLine ? (/load failed|failed to fetch|network|下載失敗|不完整/i.test(m.message) ? '網路中斷，下載沒有完成。已下載的部分會保留，請連上穩定的 Wi-Fi 後再按一次「下載並載入模型」繼續。' : '載入失敗：' + m.message) : '目前沒有網路，而且手機裡還沒有完整的模型。請到有 Wi-Fi 的地方再下載一次。'));
  } else if (m.where === 'asr') {
    // 背景載入離線 AI 辨識失敗：不影響正在進行的翻譯
    setStatus('離線 AI 辨識載入失敗：' + m.message);
  } else {
    const p = state.pending.get(m.id);
    if (p) { p.bubble.querySelector('.dst').textContent = '（翻譯失敗，請再試一次）'; state.pending.delete(m.id); }
    state.busy = false;
    setStatus(/missing-asr/.test(m.message)
      ? '新版的離線語音辨識模型還沒下載到這支手機。請在有 Wi-Fi 時打開本 App 一次（約 540 MB）；現在請改用 iPhone 內建辨識或打字。'
      : /local_files_only|allowRemoteModels|not found locally/i.test(m.message)
      ? '離線 AI 辨識的檔案還沒存到手機。請在有網路時打開本 App 一次（會自動補下載幾 MB），之後離線就能用。'
      : '發生錯誤：' + m.message);
    setButtons();
  }
}

function showSetupMsg(kind, text) {
  els.setupMsg.innerHTML = `<div class="notice ${kind}"></div>`;
  els.setupMsg.firstChild.textContent = text;
}

function setStatus(t) { els.status.textContent = t; }
// 即時字幕（iPhone 內建辨識時邊說邊顯示，大字，方便確認收音正常）
function showLive(side, lang, text) {
  els.live.hidden = false;
  els.live.classList.toggle('me', side === 'me');
  els.liveH.textContent = side === 'me' ? '🎤 正在聽中文…' : `🎤 正在聽${lang.label}…（${lang.native}）`;
  els.liveT.classList.toggle('wait', !text);
  els.liveT.textContent = text || '請說話，說的內容會出現在這裡';
  els.live.scrollTop = els.live.scrollHeight;
}
function hideLive() { els.live.hidden = true; els.live.classList.remove('locked'); }
// iPhone 有時會把網頁的麥克風整個鎖住（數值全是 0，重試也沒用）。
// 實測用過一次鍵盤 🎤 聽寫之後就恢復，所以提供「用鍵盤解鎖」
function micLocked() {
  state.micLockedAt = Date.now();
  els.live.hidden = false;
  els.live.classList.remove('me');
  els.live.classList.add('locked');
  els.liveH.textContent = '⚠ iPhone 把這個 App 的麥克風暫停了（不是對方的問題）';
  els.liveT.classList.remove('wait');
  els.liveT.innerHTML = '請按下面的按鈕，再按鍵盤上的 🎤 隨便說兩個字，按「完成」就能恢復。<button id="btnUnlock" class="unlock">🎤 用鍵盤解鎖麥克風</button><small>還是不行：把 App 往上滑關掉再打開。也可以到設定試試「麥克風一直開著」</small>';
  $('btnUnlock').onclick = () => {
    state.micUnlock = true;
    els.typeIn.value = '';
    els.typeIn.classList.add('kb-me');
    els.typeIn.placeholder = '按鍵盤上的 🎤 說「你好」，再按「完成」';
    els.typeIn.focus();
    log('使用者按「用鍵盤解鎖麥克風」');
  };
  setStatus('麥克風被暫停了：按「用鍵盤解鎖麥克風」');
}
els.typeIn.addEventListener('blur', () => {
  if (!state.micUnlock) return;
  state.micUnlock = false;
  els.typeIn.value = ''; autoGrow();
  els.typeIn.classList.remove('kb-me');
  els.typeIn.placeholder = `打字翻譯（中文或${state.other.label}）`;
  hideLive();
  log('鍵盤解鎖完成，請再試一次收音');
  setStatus(`麥克風應該恢復了，請再按「對方說${state.other.label}」`);
});
function setButtons() {
  if (!state.recording && els.live && !els.live.classList.contains('locked')) hideLive();
  const rec = state.recording;
  els.btnMe.disabled = !state.ready || state.busy || (rec && rec.side !== 'me');
  els.btnThem.disabled = !state.ready || state.busy || (rec && rec.side !== 'them');
  els.btnType.disabled = !state.ready || state.busy;
  els.btnPhrases.disabled = !state.ready || state.busy;
  if (els.recMode) updateRecMode();
  const on = rec?.side || state.kb?.side;
  els.btnMe.classList.toggle('rec', on === 'me');
  els.btnThem.classList.toggle('rec', on === 'them');
  els.btnMe.firstChild.textContent = on === 'me' ? '說完了，翻譯' : '我說中文';
  els.themLabel.textContent = on === 'them' ? '說完了，翻譯' : `對方說${state.other.label}`;
}

// ---------- 錄音（直接取 PCM，再轉成 16kHz 給 Whisper） ----------
let audioCtx = null;
let micStream = null;

// 「麥克風一直開著」（實驗，設定可開）：開一條麥克風一直不關，錄音、監看都共用它，
// 看能不能避免 iPhone 在辨識結束後把網頁的麥克風暫停。也記錄 iPhone 什麼時候把它靜音（mute 事件）
let keepStream = null, keepPeak = 0, keepCtx = null, keepTimer = null;
const keepAlive = () => keepStream && keepStream.getAudioTracks().some((t) => t.readyState === 'live');
async function ensureKeepMic() {
  if (!els.optKeepMic.checked || keepAlive()) return;
  try {
    keepStream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    const tr = keepStream.getAudioTracks()[0];
    tr.onmute = () => log('一直開著的麥克風：被 iPhone 靜音了');
    tr.onunmute = () => log('一直開著的麥克風：恢復');
    tr.onended = () => log('一直開著的麥克風：被 iPhone 關掉了');
    keepCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (keepCtx.state !== 'running') await keepCtx.resume().catch(() => {});
    const an = keepCtx.createAnalyser(); an.fftSize = 1024;
    keepCtx.createMediaStreamSource(keepStream).connect(an);
    const buf = new Float32Array(an.fftSize);
    clearInterval(keepTimer);
    keepTimer = setInterval(() => { an.getFloatTimeDomainData(buf); let m = 0; for (let i = 0; i < buf.length; i += 4) m = Math.max(m, Math.abs(buf[i])); keepPeak = m; }, 250);
    log('麥克風一直開著：已開啟');
  } catch (e) { log('麥克風一直開著：無法開啟（' + (e?.message || e) + '）'); }
}
function stopKeepMic() {
  clearInterval(keepTimer); keepTimer = null;
  keepStream?.getTracks().forEach((t) => t.stop()); keepStream = null;
  keepCtx?.close().catch(() => {}); keepCtx = null;
}
async function getMic() {
  if (els.optKeepMic.checked) { await ensureKeepMic(); if (keepAlive()) { micStream = keepStream; return keepStream; } }
  micStream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  return micStream;
}
// 錄完立刻關掉麥克風：麥克風開著時，iPhone 會把聲音切到聽筒（很小聲或聽不到）
// 辨識時的麥克風監看：2 秒內數值全是 0 就呼叫 onDead
function watchMic(onDead) {
  const m = { peak: 0, stopped: false, stream: null, ctx: null, timer: null };
  m.stop = () => {
    m.stopped = true; clearInterval(m.timer);
    m.stream?.getTracks().forEach((t) => t.stop());
    m.ctx?.close().catch(() => {});
  };
  (async () => {
    try {
      let st;
      if (els.optKeepMic.checked) { await ensureKeepMic(); }
      if (keepAlive()) st = keepStream; // 共用一直開著的麥克風（結束時不關它）
      else {
        st = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
        if (m.stopped) { st.getTracks().forEach((t) => t.stop()); return; }
        m.stream = st;
      }
      m.ctx = new (window.AudioContext || window.webkitAudioContext)();
      if (m.ctx.state !== 'running') await m.ctx.resume();
      const an = m.ctx.createAnalyser(); an.fftSize = 1024;
      m.ctx.createMediaStreamSource(st).connect(an);
      const buf = new Float32Array(an.fftSize);
      const t0 = performance.now();
      let fired = false;
      m.timer = setInterval(() => {
        an.getFloatTimeDomainData(buf);
        for (let i = 0; i < buf.length; i += 4) { const a = Math.abs(buf[i]); if (a > m.peak) m.peak = a; }
        const muted = st.getAudioTracks().some((t) => t.muted); // 被 iOS 靜音＝別的功能（辨識、聽寫）正在用麥克風，不是壞掉
        if (!fired && !muted && m.peak === 0 && performance.now() - t0 > 2000) { fired = true; onDead(); }
      }, 200);
    } catch (e) { log('麥克風監看無法啟動：' + (e?.message || e)); }
  })();
  return m;
}
function releaseMic() {
  if (micStream) { if (micStream !== keepStream) micStream.getTracks().forEach((t) => t.stop()); micStream = null; }
  if (audioCtx) { audioCtx.close().catch(() => {}); audioCtx = null; }
  try { playSrc?.stop(); } catch {}
  playCtx?.suspend?.().catch?.(() => {}); // 「聽錄音」用的播放也暫停，讓出音訊給麥克風
}
// 等上一個 iPhone 辨識真的結束（abort 之後要一點時間才會釋放麥克風），最多等 800 毫秒，再多留 250 毫秒緩衝
async function waitRecReleased() {
  const r = state.lastRec;
  if (!r) return;
  if (!r._ended) { try { r.abort(); } catch {} }
  const t0 = performance.now();
  while (!r._ended && performance.now() - t0 < 800) await new Promise((ok) => setTimeout(ok, 50));
  if (performance.now() - (r._endedAt || 0) < 250) await new Promise((ok) => setTimeout(ok, 250));
  if (state.lastRec === r) state.lastRec = null;
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    if (state.loadingNow) keepAwake(true); // 回到 App 時重新保持螢幕開啟
    // 下載因為鎖螢幕或切到別的 App 中斷：回來時自動接著下載（已下載完的檔案會保留）
    if (state.loadFailedNet && !state.ready && navigator.onLine && !els.setup.hidden) {
      state.loadFailedNet = false;
      log('回到 App，自動繼續下載');
      startLoad(false);
    }
  }
  // 鎖螢幕或切到別的 App：停止錄音／辨識、關掉麥克風
  if (document.hidden) {
    const r = state.recording;
    if (r?.builtin) {
      r.stopRequested = true; clearTimeout(r.restartTimer);
      try { r.builtin.abort(); } catch {}
      if (r.restartTimer) { state.recording = null; setButtons(); setStatus('已停止聽取（離開了 App）'); }
    }
    else if (r) { clearInterval(r.timer); try { r.src.disconnect(); r.proc.disconnect(); } catch {} state.recording = null; discardAsr(); setButtons(); setStatus('已停止錄音（離開了 App）'); }
    releaseMic();
    stopKeepMic(); // 離開 App 就關掉（隱私、省電），回來按說話時再開
  }
  // 隱私：離開 App 超過設定的時間，回來時自動清除對話
  if (document.hidden) state.hiddenAt = Date.now();
  else if (state.hiddenAt) {
    const min = Number(els.optAutoClear.value);
    const hasData = els.convo.querySelector('.bubble') || els.typeIn.value || state.log.some((l) => l.sensitive);
    if (min > 0 && Date.now() - state.hiddenAt > min * 60000 && hasData) {
      clearConvo();
      setStatus(`離開超過 ${min} 分鐘，已自動清除對話（保護隱私）`);
    }
    state.hiddenAt = 0;
  }
});

async function startRec(side) {
  if (state.startingMic) return;
  if (els.live.classList.contains('locked')) hideLive();
  if (state.confirm) { els.typeIn.value = ''; autoGrow(); clearConfirm(); }
  // 不在這裡「解鎖朗讀」：解鎖會念一個無聲的字，跟辨識同時開始會互搶音訊。改在按其他按鈕（例如確認、翻譯）時解鎖
  if (window.speechSynthesis?.speaking || window.speechSynthesis?.pending) speechSynthesis.cancel(); // 先停掉朗讀，免得把自己念的譯文錄進去
  const lang = side === 'me' ? ZH : state.other;
  if (els.optRec.value === 'builtin' && SR && !state.builtinBroken[lang.key]) { releaseMic(); return startBuiltin(side, lang); }
  state.startingMic = true;
  // iPhone 剛用過內建辨識時，麥克風可能還被它佔著，錄到的會是完全無聲：先確實關掉它
  let stream;
  try {
    await waitRecReleased();
    releaseMic();
    stream = await getMic();
    if (document.hidden) throw new Error('hidden'); // 拿到麥克風前就切走了 App // 先拿到麥克風，再建立音訊處理（反過來在 iPhone 上偶爾會錄到無聲）
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state !== 'running') await audioCtx.resume();
  } catch (e) {
    if (e?.message !== 'hidden') { setStatus('無法使用麥克風：請到「設定 > Safari > 麥克風」允許'); log('麥克風錯誤：' + e); }
    releaseMic();
    return;
  } finally { state.startingMic = false; }
  const chunks = [];
  const rec = { side, src: null, proc: null, chunks, timer: null, rate: audioCtx.sampleRate, peak: 0, reattach: 0, reattaching: false };
  const wire = (ctx, st) => {
    rec.src = ctx.createMediaStreamSource(st);
    rec.proc = ctx.createScriptProcessor(4096, 1, 1);
    rec.proc.onaudioprocess = (e) => {
      const d = e.inputBuffer.getChannelData(0);
      for (let i = 0; i < d.length; i += 16) { const a = Math.abs(d[i]); if (a > rec.peak) rec.peak = a; }
      chunks.push(new Float32Array(d));
    };
    rec.src.connect(rec.proc);
    rec.proc.connect(ctx.destination);
  };
  wire(audioCtx, stream);
  const started = performance.now();
  let checkAt = 1.5;
  // 錄了 1.5 秒還是完全無聲（數值全是 0，不是安靜而已）：自動重新接上麥克風
  // 整組重建（麥克風＋音訊處理），只換麥克風在 iPhone 上常常還是無聲
  async function reattach() {
    if (rec.reattaching) return;
    rec.reattaching = true;
    rec.reattach++;
    log(`麥克風沒有訊號，自動重新接上（第 ${rec.reattach} 次）`);
    setStatus('麥克風重新接上中…請繼續說');
    try {
      try { rec.src.disconnect(); rec.proc.disconnect(); } catch {}
      releaseMic();
      if (keepStream) stopKeepMic(); // 一直開著的那條也沒聲音：整條重開
      const s2 = await getMic();
      if (state.recording !== rec) { s2.getTracks().forEach((t) => t.stop()); return; }
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state !== 'running') await audioCtx.resume();
      rec.rate = audioCtx.sampleRate;
      chunks.length = 0; // 前面無聲的部分不要
      wire(audioCtx, s2);
    } catch (e) { log('重新接上麥克風失敗：' + e); }
    finally { rec.reattaching = false; }
  }
  rec.timer = setInterval(() => {
    const s = (performance.now() - started) / 1000;
    if (rec.peak === 0 && s >= checkAt && rec.reattach < 2) { checkAt = s + 1.5; reattach(); return; }
    setStatus(`錄音中… ${s.toFixed(0)} 秒（最多 ${MAX_SEC} 秒）`);
    if (s >= MAX_SEC) stopRec();
  }, 250);
  state.recording = rec;
  setButtons();
  setStatus('錄音中…');
  prewarmAsr(side === 'me' ? ZH : state.other);
}

async function stopRec() {
  const r = state.recording;
  if (!r) return;
  if (r.builtin) {
    r.stopRequested = true;
    if (r.restartTimer) { // 正在等自動重新聽：直接結束
      clearTimeout(r.restartTimer); state.recording = null; setButtons(); setStatus('沒聽到內容，請再按一次說話'); return;
    }
    try { r.builtin.stop(); } catch {}
    setStatus('辨識中…'); return;
  }
  state.recording = null;
  clearInterval(r.timer);
  try { r.src.disconnect(); r.proc.disconnect(); } catch {}
  releaseMic();
  if (r.peak === 0) {
    log(`離線 AI 收音（${(r.side === 'me' ? ZH : state.other).label}）：完全沒有訊號，不送出辨識`);
    discardAsr();
    setButtons();
    micLocked();
    return;
  }
  const len = r.chunks.reduce((a, c) => a + c.length, 0);
  const pcm = new Float32Array(len);
  let off = 0;
  for (const c of r.chunks) { pcm.set(c, off); off += c.length; }
  if (len / r.rate < 0.4) { discardAsr(); setStatus('太短了，請按一下後再說話'); setButtons(); return; }
  const audio = await resample(pcm, r.rate, 16000);
  let peak = 0, sum = 0;
  for (const x of audio) { const a = Math.abs(x); if (a > peak) peak = a; sum += x * x; }
  const rms = Math.sqrt(sum / audio.length);
  log(`離線 AI 收音（${(r.side === 'me' ? ZH : state.other).label}，${navigator.onLine ? '有網路' : '離線'}）：峰值 ${peak.toFixed(3)}，平均 ${rms.toFixed(4)}（取樣率 ${r.rate}）`);
  translateAudio(r.side, audio, len / r.rate, peak < 0.02);
}

async function resample(pcm, fromRate, toRate) {
  if (fromRate === toRate) return pcm;
  const frames = Math.ceil(pcm.length * toRate / fromRate);
  const off = new OfflineAudioContext(1, frames, toRate);
  const buf = off.createBuffer(1, pcm.length, fromRate);
  buf.copyToChannel(pcm, 0);
  const s = off.createBufferSource();
  s.buffer = buf; s.connect(off.destination); s.start();
  const out = await off.startRendering();
  return out.getChannelData(0).slice();
}

// iPhone 內建語音辨識（Siri 聽寫）：中文準很多；不能用時自動改用離線 AI
// iPhone 的網頁辨識有時會給出「累積的全文」（後一段已包含前面全部），直接接起來就會重複。
// 只處理這種情況（後一段開頭就是前面的全文 → 取代）。
// 說話者真的重複說的句子（例如「我不想活了……我不想活了」）一律保留，不刪：寧可多一次，也不能漏掉。
const norm = (x) => x.toLowerCase().replace(/[\s\p{P}]/gu, '');
function mergeResults(parts) {
  let out = '';
  for (let t of parts) {
    t = t.trim();
    if (!t) continue;
    const a = norm(out), b = norm(t);
    if (a && b.length > a.length && b.startsWith(a)) { out = t; continue; }
    out += (!out || /[\u3400-\u9fff]$/.test(out) || /^[\u3400-\u9fff]/.test(t) ? '' : ' ') + t;
  }
  return out.trim();
}

// 對方說完：用大字給對方看辨識結果，請對方用自己的語言確認（你看不懂對方的語言，只有對方能判斷對不對）
function askThem(text, engine) {
  const L = state.other;
  els.ctAsk.textContent = L.ask;
  els.ctAskZh.textContent = `請對方確認：這是他說的${L.label}嗎？`;
  els.ctText.value = text;
  els.ctText.lang = L.tts;
  els.ctEdit.textContent = `✎ ${L.edit}（可修改錯字）`;
  els.ctYes.innerHTML = ''; els.ctYes.append('✓ ' + L.yes, Object.assign(document.createElement('small'), { textContent: '對，翻譯' }));
  els.ctNo.innerHTML = ''; els.ctNo.append('✗ ' + L.no, Object.assign(document.createElement('small'), { textContent: '不對，重說' }));
  let edited = false;
  els.ctText.oninput = () => { edited = true; };
  els.ctYes.onclick = () => {
    const t = els.ctText.value.trim();
    els.confirmThem.close();
    if (!t) return;
    logS(`對方確認${edited ? '並修改' : ''}：「${t}」${edited ? `（原本：「${text}」）` : ''}`);
    translateGiven('them', t, engine + (edited ? '・對方修改過' : '・對方確認'));
  };
  els.ctNo.onclick = () => {
    els.confirmThem.close();
    logS(`對方說辨識不對：「${text}」`);
    setStatus(`辨識不對，請對方再按「對方說${L.label}」重說一次（可以說慢一點、靠近手機）`);
  };
  els.confirmThem.showModal();
  setStatus('請對方確認辨識的文字');
}

// 辨識到文字之後：我說中文時先讓使用者確認／修改（設定可關），對方說話則直接翻譯
function gotSpeech(side, text, engine) {
  if (side === 'them' && els.optConfirmThem.checked) { askThem(text, engine); return; }
  if (side === 'me' && els.optConfirm.checked) {
    state.confirm = { side, engine };
    els.typeIn.value = text;
    els.typeIn.classList.add('confirm');
    autoGrow();
    setStatus('請確認下方文字，有錯可以點進去修改，再按「翻譯」');
    return;
  }
  translateGiven(side, text, engine);
}

// iPhone 的網頁辨識不太穩：常常第一次正常，下一次就收不到聲音（特別是剛念完譯文時）。
// 對策：每次開始前先停掉上一個辨識、等朗讀完全結束；如果一開始就沒收到聲音，自動重新啟動一次。
// 有網路時「沒聽到」不會改用離線 AI（只有真的不能用、或離線時連續沒結果才改）。
function startBuiltin(side, lang, attempt = 0) {
  // 上一個辨識還沒結束（很少見）：先等它釋放麥克風再開始，避免新舊兩個重疊
  if (state.lastRec && !state.lastRec._ended) {
    if (attempt === 0 && !state.recording) {
      state.recording = { side, builtin: null, timer: null, startedAt: performance.now(), waiting: true };
      setButtons(); setStatus('準備麥克風…');
      waitRecReleased().then(() => { const c = state.recording; if (c?.waiting && !c.stopRequested) { state.recording = null; startBuiltin(side, lang, 0); } else if (c?.waiting) { state.recording = null; setButtons(); } });
      return;
    }
    try { state.lastRec.abort(); } catch {}
  }
  const rec = new SR();
  state.lastRec = rec;
  rec.lang = lang.tts;
  rec.continuous = true;
  rec.interimResults = true;
  let finalText = '', err = null, gotAudio = false;
  let raw = [];
  const t0 = performance.now();
  const ev = [];
  const mark = (n) => ev.push(`${n}@${((performance.now() - t0) / 1000).toFixed(1)}`);
  rec.onstart = () => mark('開始');
  rec.onaudiostart = () => { gotAudio = true; mark('收音'); };
  rec.onsoundstart = () => mark('有聲音');
  rec.onspeechstart = () => mark('有說話');
  rec.onresult = (e) => {
    if (state.recording && state.recording.builtin !== rec) return; // 舊的辨識晚到的結果不要
    raw = Array.from(e.results, (r) => (r.isFinal ? '✓' : '…') + r[0].transcript);
    finalText = mergeResults(Array.from(e.results, (r) => r[0].transcript));
    showLive(side, lang, finalText);
    setStatus('有聽到聲音，說完再按一次');
  };
  rec.onerror = (e) => { err = e.error; mark('錯誤:' + e.error); };
  rec.onend = () => {
    rec._ended = true; rec._endedAt = performance.now();
    mark('結束');
    mon?.stop();
    if (mon) ev.push(`監看峰值${mon.peak.toFixed(3)}`);
    if (keepStream) ev.push(`常開麥克風${keepAlive() ? (keepStream.getAudioTracks()[0].muted ? '(靜音中)' : '') : '(已關)'}`);
    clearInterval(timer);
    log(`iPhone 辨識過程（${lang.label}，第 ${attempt + 1} 次啟動，${navigator.onLine ? '有網路' : '離線'}）：${ev.join(' ')}`);
    const cur = state.recording;
    if (!cur || cur.builtin !== rec) return; // 已經被新的取代（例如離開 App）
    const text = finalText.trim();
    if (raw.length) logS(`iPhone 辨識原始片段 ${raw.length} 段：${raw.join('｜').slice(0, 300)}`);
    // iPhone 大約 5 秒沒偵測到說話就會自己停掉（錯誤 aborted）。還沒按「說完了」、也還沒聽到內容時，
    // 自動重新開始聽，直到使用者按結束或滿 30 秒，看起來就像一直在聽（不用使用者再按）
    // 自動繼續聽的次數：離線時「從沒成功過」的語言可能根本沒有離線辨識，只重試 1 次，不要讓人對著手機白說 30 秒
    state.srEndedAt = performance.now();
    if (rec._locked) { state.recording = null; setButtons(); micLocked(); return; }
    const elapsed = (performance.now() - (cur.startedAt || t0)) / 1000;
    const offlineUnknown = !navigator.onLine && localStorage.getItem('srOffline:' + lang.key) !== '1';
    const maxRestarts = offlineUnknown ? 1 : 3;
    if (!text && !cur.stopRequested && elapsed < MAX_SEC - 2 && attempt < maxRestarts && !['not-allowed', 'service-not-allowed', 'language-not-supported', 'network'].includes(err)) {
      const delay = [400, 800, 1200][attempt] || 1200; // 間隔逐次拉長，讓 iPhone 有時間釋放麥克風
      log(`iPhone 辨識自己停了（沒聽到內容），${delay} 毫秒後自動繼續聽（第 ${attempt + 2} 次）`);
      setStatus('請說話…（還在聽，說完再按一次）');
      cur.restartTimer = setTimeout(() => {
        cur.restartTimer = null;
        if (state.recording !== cur) return;
        if (cur.stopRequested) { state.recording = null; setButtons(); setStatus('沒聽到內容，請再按一次說話'); return; }
        startBuiltin(side, lang, attempt + 1);
      }, delay);
      return;
    }
    state.recording = null;
    setButtons();
    if (text) {
      state.builtinEmpty[lang.key] = 0;
      if (!navigator.onLine) localStorage.setItem('srOffline:' + lang.key, '1'); // 記住：這個語言離線也能用
      gotSpeech(side, text, 'iPhone 辨識');
      return;
    }
    const heardSpeech = ev.some((x) => x.startsWith('有說話'));
    state.builtinEmpty[lang.key] = (state.builtinEmpty[lang.key] || 0) + 1;
    const n = state.builtinEmpty[lang.key];
    log(`iPhone 內建辨識沒有結果（${lang.label}，錯誤：${err || '無'}，收音：${gotAudio ? '有' : '無'}，連續第 ${n} 次）`);
    const hard = err && !['no-speech', 'aborted', 'network'].includes(err);
    // 離線時連續沒結果：這個語言可能沒有離線辨識。但離線成功過的語言（例如中文、越南文）不改，只請對方再說一次
    const offlineOK = localStorage.getItem('srOffline:' + lang.key) === '1';
    // 離線時從沒成功過的語言：這輪（已自動重試過）還是沒有，就改用離線 AI；離線遇到 network 錯誤代表這個語言要連網
    const offlineFail = !navigator.onLine && !offlineOK && (n >= 1 || err === 'network');
    if (hard || offlineFail || (err === 'network' && n >= 2)) {
      state.builtinBroken[lang.key] = true; updateRecMode();
      const why = offlineFail || err === 'network' ? `沒網路時${lang.label}可能不能用` : err === 'language-not-supported' ? `不支援${lang.label}` : err === 'not-allowed' ? '請確認「設定 > Safari > 麥克風」已允許，並在「設定 > 一般 > 鍵盤」開啟聽寫' : err === 'service-not-allowed' ? '請在「設定 > 一般 > 鍵盤」開啟聽寫' : err;
      setStatus(`iPhone 內建辨識不能用（${why}），${lang.label}已改用離線 AI，請再按一次說話`);
      return;
    }
    setStatus(n >= 3
      ? `iPhone 辨識一直聽不到${lang.label}。可以按上方「離線 AI」切換，或點下方輸入框打字`
      : heardSpeech ? '沒辨識出內容，請再按一次，說慢一點'
      : side === 'them' ? '沒收到聲音：請對方再說一次，或按上方「離線 AI」切換收音方式'
      : '沒偵測到說話：請靠近手機（約 20～30 公分）、大聲一點，再按一次');
  };
  // 30 秒上限從第一次開始聽算起（自動繼續聽的也一樣）
  const started = (attempt > 0 && state.recording?.startedAt) || performance.now();
  const timer = setInterval(() => {
    if ((performance.now() - started) / 1000 >= MAX_SEC) { clearInterval(timer); try { rec.stop(); } catch {} }
  }, 500);
  // 同時開一條麥克風監看音量（設定可關）：
  // 1) iPhone 辨識時有時不讓麥克風保持啟動（WebKit 已知問題），多一條收音可能讓它保持啟動；
  // 2) 監看到「完全沒聲音」（數值全是 0）就知道麥克風死了，馬上重新開始，不用等使用者說完才發現
  let mon = null;
  if (els.optMicWatch.checked) mon = watchMic(() => {
    const cur = state.recording;
    if (cur?.builtin !== rec || finalText.trim()) return;
    cur.deadCount = (cur.deadCount || 0) + 1;
    if (cur.deadCount >= 2) { // 重開一次還是沒聲音：iPhone 把麥克風鎖住了，再重試也沒用
      log('監看到麥克風完全沒聲音（重開後仍然沒有），判定麥克風被鎖住');
      rec._locked = true;
    } else {
      log('監看到麥克風完全沒聲音，重新開始聽');
      setStatus('麥克風重新接上中…請再說一次');
    }
    try { rec.abort(); } catch {}
  });
  try { rec.start(); } catch (e) {
    mon?.stop();
    clearInterval(timer);
    log('iPhone 辨識無法啟動：' + e);
    if (attempt === 0 && state.recording == null) { state.builtinBroken[lang.key] = true; setStatus('iPhone 內建辨識不能用，已改用離線 AI，請再按一次'); }
    else { state.recording = null; setButtons(); setStatus('iPhone 辨識無法啟動，請再按一次'); }
    return;
  }
  if (attempt > 0 && state.recording) { state.recording.builtin = rec; state.recording.timer = timer; return; }
  state.recording = { side, builtin: rec, timer, startedAt: performance.now() };
  setButtons();
  setStatus('請說話…（說完再按一次）');
  showLive(side, lang, '');
}

function onTalk(side) {
  if (!state.ready || state.busy) return;
  applyAudioSession('說話前');
  if (els.optKeepMic.checked && !keepAlive()) ensureKeepMic();
  if (state.recording) { if (state.recording.side === side) stopRec(); return; }
  if (side === 'me' && els.optKbMe.checked) { kbTalk(side); return; }
  if (state.kb) { if (els.typeIn.value.trim()) { setStatus('請先按「說完了，翻譯」送出中文，或清空文字'); return; } endKb(); els.typeIn.blur(); }
  startRec(side);
}
// ---------- 鍵盤聽寫：按按鈕 → 打開鍵盤，用鍵盤上的 🎤 說話，再按一次按鈕送出 ----------
// （網頁沒辦法直接開啟聽寫，也沒辦法幫忙切換鍵盤語言，只能提示）
function kbTalk(side) {
  const kb = state.kb;
  const text = els.typeIn.value.trim();
  if (kb && kb.side === side) { // 再按一次：送出
    if (!text) { endKb(); setStatus('沒有文字，已取消'); return; }
    els.btnType.click();
    return;
  }
  if (text && !kb && !state.confirm) { setStatus('下方輸入框還有文字，請先按「翻譯」送出或清空'); els.typeIn.focus(); return; }
  if (kb && text) { setStatus('請先按「說完了，翻譯」送出這段，或清空文字'); els.typeIn.focus(); return; }
  if (state.confirm) { els.typeIn.value = ''; autoGrow(); clearConfirm(); }
  if (window.speechSynthesis?.speaking || window.speechSynthesis?.pending) speechSynthesis.cancel();
  const lang = side === 'me' ? ZH : state.other;
  state.kb = { side, lang };
  els.typeIn.lang = lang.tts;
  els.typeIn.classList.add(side === 'me' ? 'kb-me' : 'kb-them');
  els.typeIn.placeholder = side === 'me' ? '按鍵盤上的 🎤 說中文' : `${lang.kb}（請按鍵盤上的 🎤 說${lang.label}）`;
  setButtons();
  els.typeIn.focus(); // 在按鈕點擊當下 focus，iPhone 才會跳出鍵盤
  setStatus(side === 'me'
    ? '請按鍵盤右下角的 🎤 說中文，說完按「說完了，翻譯」。鍵盤不是中文的話，先按 🌐 切換'
    : `請對方按鍵盤上的 🎤 說${lang.label}（鍵盤不是${lang.label}的話，先長按 🌐 切換到${lang.label}），說完按「說完了，翻譯」`);
  log(`鍵盤聽寫開始（${lang.label}）`);
}
function endKb() {
  if (!state.kb) return;
  state.kb = null;
  els.typeIn.classList.remove('kb-me', 'kb-them');
  els.typeIn.lang = 'zh-TW';
  els.typeIn.placeholder = `打字翻譯（中文或${state.other.label}）`;
  setButtons();
}
els.btnMe.onclick = () => onTalk('me');
els.btnThem.onclick = () => onTalk('them');

// ---------- 翻譯 ----------
function showEmpty() {
  els.convo.innerHTML = `<div class="empty">點「我說中文」或「對方說${state.other.label}」<br>說完再點一次，就會翻譯並念出來。<br><br>建議一次說一兩句，效果比較好。<br>也可以點下方輸入框，用鍵盤上的 🎤 聽寫再按「翻譯」，<br>或點「📋 常用句」。</div>`;
  updateConvoTools();
}
function updateConvoTools() {
  const has = !!els.convo.querySelector('.bubble');
  els.btnExport.hidden = !has;
  els.btnClear.hidden = !has;
}

function newBubble(side) {
  const empty = els.convo.querySelector('.empty');
  if (empty) empty.remove();
  const b = document.createElement('div');
  b.className = 'bubble ' + side;
  const from = side === 'me' ? ZH : state.other;
  const to = side === 'me' ? state.other : ZH;
  b.innerHTML = `<div class="who"></div><div class="src">…</div><div class="dst">…</div><div class="back" hidden></div><div class="meta"><button class="say" hidden>🔊 再念一次</button><button class="play" hidden>▶ 聽錄音</button><span class="t"></span></div>`;
  b.querySelector('.who').textContent = `${from.label} → ${to.label}`;
  b.dataset.time = String(Date.now());
  els.convo.appendChild(b);
  updateConvoTools();
  els.main.scrollTop = els.main.scrollHeight;
  return { b, from, to };
}

// 「聽錄音」只保留最近 5 則（每則最多約 2 MB），舊的釋放記憶體
const recordings = [];
function translateAudio(side, audio, sec, lowVolume = false) {
  const { b, from, to } = newBubble(side);
  const entry = { b, pcm: audio.slice() };
  recordings.push(entry);
  while (recordings.length > 5) { const old = recordings.shift(); old.pcm = null; old.b.querySelector('.play')?.remove(); }
  const play = b.querySelector('.play');
  play.hidden = false;
  play.onclick = () => entry.pcm && playPcm(entry.pcm);
  const id = ++state.seq;
  const asrOnly = side === 'me' ? els.optConfirm.checked : els.optConfirmThem.checked;
  state.pending.set(id, { bubble: b, from, to, sec, engine: '離線 AI 辨識', t0: performance.now(), asrOnly, side, lowVolume });
  state.busy = true; setButtons();
  setStatus('處理中…');
  runAsrIsolated(id, audio, from, to, asrOnly);
}

// 離線 AI 辨識：翻譯模型和辨識模型同時放在記憶體裡 iPhone 撐不住。
// 所以先關掉翻譯的背景程式，另開一個乾淨的背景程式只做辨識，做完關掉（記憶體完全釋放），再把翻譯模型載回來（約 2 秒）
async function runAsrIsolated(id, audio, from, to, asrOnly) {
  const model = asrFor(from);
  const p = state.pending.get(id);
  const fail = (msg) => {
    if (p) { p.bubble.querySelector('.dst').textContent = '（辨識失敗，請再試一次）'; state.pending.delete(id); }
    state.busy = false; setButtons(); setStatus(msg);
  };
  if (state.asrMissing.includes(model)) {
    fail('新版的離線語音辨識模型還沒下載到這支手機。請在有 Wi-Fi 時打開本 App 一次（約 540 MB）；現在請改用 iPhone 內建辨識或打字。');
    return;
  }
  // 錄音時已經預先載入好的辨識程式：直接用
  let w = null;
  const pre = state.asrW;
  state.asrW = null;
  if (pre && pre.model === model && await pre.loaded) w = pre.w;
  else if (pre) { pre.cancelled = true; await pre.loaded; pre.w?.terminate(); }
  if (!w) {
    // 等上一句的回譯做完，才關掉翻譯程式
    for (let i = 0; i < 150 && state.backPending.size; i++) await new Promise((ok) => setTimeout(ok, 100));
    state.backPending.clear();
    worker?.terminate(); worker = null;
  }
  const fast = els.optFastAsr.checked && self.crossOriginIsolated;
  if (fast) localStorage.setItem('fastAsrRunning', '1'); // 多執行緒辨識時閃退的話，下次打開自動關掉
  const res = await new Promise((ok) => {
    w ||= new Worker(asrWorkerUrl(), { type: 'module' });
    w.onmessage = (ev) => {
      const m = ev.data;
      if (m.type === 'stage' && m.id === id) setStatus(m.text);
      else if (m.type === 'log') log(m.text);
      else if (m.type === 'asrDone') { w.terminate(); ok(m); }
    };
    w.onerror = (e) => { w.terminate(); ok({ error: e.message || '背景程式錯誤（可能是記憶體不足）' }); };
    w.postMessage({ type: 'asrOnce', id, audio, from, model }, [audio.buffer]);
  });
  localStorage.removeItem('fastAsrRunning');
  // 重新載入翻譯模型（背景進行；要請對方確認文字時，確認的同時就在載入，不用乾等）
  reloadMt();
  const mtOK = () => state.mtReload ? state.mtReload.then(() => true, (e) => { log('重新載入翻譯模型失敗：' + e.message); fail('翻譯模型重新載入失敗，請把本 App 完全關掉再打開'); return false; }) : Promise.resolve(true);
  if (!res.error && res.text && asrOnly && state.pending.has(id)) {
    p.asrSec = res.sec;
    onResult({ id, heard: res.text, translated: '', asrSec: res.sec, mtSec: 0 });
    mtOK();
    return;
  }
  setStatus('載入翻譯模型…');
  if (!(await mtOK())) return;
  if (res.error) { log('離線 AI 辨識錯誤：' + res.error); fail(/memory|alloc|RangeError/i.test(res.error) ? '手機記憶體不足，辨識失敗。請關掉其他 App 再試，或改用 iPhone 內建辨識' : '辨識失敗：' + res.error); return; }
  if (!state.pending.has(id)) return; // 中途被清除了
  p.asrSec = res.sec;
  if (!res.text || asrOnly) { onResult({ id, heard: res.text, translated: '', asrSec: res.sec, mtSec: 0 }); return; }
  p.bubble.querySelector('.src').textContent = res.text;
  setStatus('翻譯中…');
  worker.postMessage({ type: 'run', id, text: res.text, from, to });
}

function translateText(text) {
  // 中文字佔大部分才當成中文（外文句子夾一個中文地名、人名時，仍當成對方語言）
  const letters = text.replace(/[\s\p{P}\d]/gu, '');
  const zh = (letters.match(/[\u3400-\u9fff]/g) || []).length;
  const isZh = zh > 0 && zh / letters.length >= 0.3;
  translateGiven(isZh ? 'me' : 'them', text, '');
}
function translateGiven(side, text, engine, extra = {}) {
  const { b, from, to } = newBubble(side);
  const id = ++state.seq;
  b.querySelector('.src').textContent = text;
  state.pending.set(id, { bubble: b, from, to, sec: 0, engine, t0: performance.now(), ...extra });
  state.busy = true; setButtons();
  setStatus(state.mtReload ? '載入翻譯模型…' : '翻譯中…');
  const go = () => { setStatus('翻譯中…'); worker.postMessage({ type: 'run', id, text, from, to }); };
  if (state.mtReload) state.mtReload.then(go, () => { state.pending.delete(id); state.busy = false; setButtons(); setStatus('翻譯模型重新載入失敗，請把本 App 完全關掉再打開'); });
  else go();
}
function autoGrow() {
  els.typeIn.style.height = 'auto';
  els.typeIn.style.height = Math.min(els.typeIn.scrollHeight, 140) + 'px';
}
function clearConfirm() {
  state.confirm = null;
  els.typeIn.classList.remove('confirm');
}
els.btnType.onclick = () => {
  const t = els.typeIn.value.trim();
  if (!t || !state.ready || state.busy) return;
  const c = state.confirm;
  const kb = state.kb;
  els.typeIn.value = '';
  autoGrow();
  clearConfirm();
  endKb();
  els.typeIn.blur();
  if (kb) { logS(`鍵盤聽寫送出（${kb.lang.label}）：「${t}」`); translateGiven(kb.side, t, '鍵盤聽寫'); }
  else if (c) { logS(`確認後送出：「${t}」`); translateGiven(c.side, t, c.engine + (c.edited ? '（已修改）' : '')); }
  else translateText(t);
};
els.typeIn.addEventListener('input', () => { autoGrow(); if (state.confirm) state.confirm.edited = true; });
els.typeIn.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); els.btnType.click(); } });

function onResult(m) {
  const p = state.pending.get(m.id);
  state.pending.delete(m.id);
  state.busy = false; setButtons();
  if (!p) return;
  const { bubble: b, to, sec } = p;
  if (!m.heard) {
    b.querySelector('.src').textContent = '（沒聽清楚）';
    b.querySelector('.dst').textContent = '請靠近手機再說一次';
    setStatus(p.lowVolume ? '收音音量很小，請靠近手機再說一次' : '沒聽到內容，請再試一次');
    return;
  }
  if (p.asrOnly) {
    b.remove();
    if (!els.convo.querySelector('.bubble')) showEmpty(); else updateConvoTools();
    logS(`離線 AI 辨識（待確認）：「${m.heard}」`);
    gotSpeech(p.side, m.heard, p.engine);
    return;
  }
  b.querySelector('.src').textContent = m.heard;
  b.querySelector('.dst').textContent = m.translated;
  if (p.asrSec) m.asrSec = p.asrSec;
  b.querySelector('.t').textContent = (p.engine ? p.engine + '・' : '') + (sec ? `辨識 ${m.asrSec.toFixed(1)} 秒・` : '') + `翻譯 ${m.mtSec.toFixed(1)} 秒`;
  const btn = b.querySelector('.say');
  btn.hidden = false;
  btn.onclick = () => speak(m.translated, to);
  if (p.phrase) phraseBubbleExtras(b, p.phrase, to, m.translated);
  if (els.optBack.checked) {
    const bk = b.querySelector('.back');
    bk.hidden = false;
    const label = p.from.key === 'zh' || !p.from.back ? '回譯檢查' : `${p.from.back}（回譯）`;
    bk.innerHTML = `<b></b><span>回譯中…</span>`;
    bk.firstChild.textContent = label + '：';
    bk.dataset.backId = String(m.id);
    state.backPending.set(m.id, { bk, heard: m.heard, from: p.from });
    worker?.postMessage({ type: 'back', id: m.id, text: m.translated, src: to.nllb, tgt: p.from.nllb });
  }
  els.main.scrollTop = els.main.scrollHeight;
  logS(`${p.from.label}→${to.label}｜${p.engine || '打字'}｜錄音 ${sec.toFixed(1)}s｜辨識 ${m.asrSec.toFixed(1)}s｜翻譯 ${m.mtSec.toFixed(1)}s｜「${m.heard}」→「${m.translated}」`);
  // 我說的話：先看回譯，確認意思對了才念給對方聽（翻錯就換個說法，不會把錯的翻譯念出去）
  if (p.from.key === 'zh' && !p.phrase && els.optHold.checked && els.optBack.checked) {
    holdForCheck(b, p, m, to);
    return;
  }
  if (p.from.key === 'zh' && !p.phrase) addSaveBtn(b, m.heard, m.translated, to);
  setStatus(p.lowVolume ? '完成（收音音量很小，下次請靠近手機說話）' : '完成');
  // 翻成中文的（對方說的話）預設不念：給輔導人員看螢幕就好。
  // 實測：對方說完 1～3 秒內念中文，iPhone 常把網頁的麥克風卡死（之後怎麼重開都是 0）
  if (els.optSpeak.checked && (to.key !== 'zh' || els.optSpeakZh.checked)) speak(m.translated, to);
  else if (to.key === 'zh') log('中文翻譯不念出來（設定）');
}
function holdForCheck(b, p, m, to) {
  b.classList.add('held');
  b.querySelector('.say').hidden = true;
  const box = document.createElement('div');
  box.className = 'hold';
  box.innerHTML = `<div class="hold-q">看一下上面的回譯，意思對嗎？</div><div class="hold-btns"><button class="hold-ok">✓ 對，念給對方聽</button><button class="hold-no">✗ 不對，換個說法</button></div>`;
  b.querySelector('.meta').before(box);
  setStatus('請先看回譯，意思對了再按「✓ 對，念給對方聽」');
  els.main.scrollTop = els.main.scrollHeight;
  box.querySelector('.hold-ok').onclick = () => {
    box.remove(); b.classList.remove('held');
    b.querySelector('.say').hidden = false;
    b.querySelector('.t').textContent += '・回譯確認';
    logS('回譯確認後念出');
    addSaveBtn(b, m.heard, m.translated, to);
    setStatus('完成');
    speak(m.translated, to); // 在按鈕點擊時念，iPhone 一定允許
  };
  box.querySelector('.hold-no').onclick = () => {
    logS(`回譯不對，放棄這句：「${m.heard}」→「${m.translated}」`);
    b.remove();
    if (!els.convo.querySelector('.bubble')) showEmpty(); else updateConvoTools();
    // 原句放回輸入框，可以直接修改或換個說法
    els.typeIn.value = m.heard;
    autoGrow();
    state.confirm = { side: 'me', engine: (p.engine || '打字') + '・換說法' };
    els.typeIn.classList.add('confirm');
    els.typeIn.focus();
    setStatus('換個說法試試：拆成短句、把主詞說清楚（例如「雇主」不要說「他」），改好再按「翻譯」');
  };
}

function onBack(m) {
  const q = state.backPending.get(m.id);
  state.backPending.delete(m.id);
  if (!q || q.bk.dataset.backId !== String(m.id)) return; // 已經有更新的回譯，舊結果不要蓋上去
  q.bk.lastChild.textContent = m.back || '（回譯失敗）';
  logS(`回譯（${q.from.label}）：「${m.back}」${m.sec ? `（${m.sec.toFixed(1)} 秒）` : ''}`);
}

// ---------- 逐字稿匯出、清除對話 ----------
const pad = (n) => String(n).padStart(2, '0');
const fmtTime = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const fmtDate = (d) => `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;

function buildTranscript() {
  const bs = [...els.convo.querySelectorAll('.bubble')];
  if (!bs.length) return null;
  const t0 = new Date(Number(bs[0].dataset.time)), t1 = new Date(Number(bs[bs.length - 1].dataset.time));
  const langs = [...new Set(bs.map((b) => b.querySelector('.who').textContent.split(' → ').find((x) => x !== '中文')))].join('、');
  const lines = [
    '離線翻譯　雙語逐字稿',
    `日期：${fmtDate(t0)}　${fmtTime(t0)}–${fmtTime(t1)}`,
    `對方語言：${langs}`,
    `共 ${bs.length} 則`,
    '※ 本逐字稿由手機離線 AI 辨識與翻譯產生，可能有錯誤，僅供紀錄參考；重要內容請以真人通譯確認。',
    '※ 內容含個人資料，請依機關規定保存，用完請刪除手機上的檔案。',
    '────────────────────',
  ];
  for (const b of bs) {
    const t = new Date(Number(b.dataset.time));
    const meta = (b.querySelector('.t')?.textContent || '').replace(/・?(辨識|翻譯) [\d.]+ 秒/g, '').replace(/^・|・$/g, '');
    lines.push('', `[${fmtTime(t)}] ${b.querySelector('.who').textContent}${meta ? `（${meta}）` : ''}`);
    lines.push(`原文：${b.querySelector('.src').textContent}`);
    lines.push(`譯文：${b.querySelector('.dst').textContent}`);
    const bk = b.querySelector('.back');
    if (bk && !bk.hidden && bk.lastChild) lines.push(`回譯：${bk.lastChild.textContent}`);
    const w = b.querySelector('.phr-warn');
    if (w) lines.push(`註：${w.textContent.replace(/^⚠\s*/, '')}`);
  }
  return { text: lines.join('\n') + '\n', name: `逐字稿_${t0.getFullYear()}${pad(t0.getMonth() + 1)}${pad(t0.getDate())}_${pad(t0.getHours())}${pad(t0.getMinutes())}.txt` };
}

// 輔導紀錄用：只留中文（我說的中文原句＋對方說的話的中文翻譯），方便直接貼進輔導紀錄
function buildRecord() {
  const bs = [...els.convo.querySelectorAll('.bubble')].filter((b) => !/沒聽清楚/.test(b.querySelector('.src').textContent));
  if (!bs.length) return null;
  const t0 = new Date(Number(bs[0].dataset.time)), t1 = new Date(Number(bs[bs.length - 1].dataset.time));
  const langs = [...new Set(bs.map((b) => b.querySelector('.who').textContent.split(' → ').find((x) => x !== '中文')))].join('、');
  const lines = [
    '輔導紀錄（翻譯對話內容）',
    `日期：${fmtDate(t0)}　${fmtTime(t0)}–${fmtTime(t1)}`,
    `個案使用語言：${langs}（以手機離線翻譯溝通）`,
    '※ 個案的話是機器翻譯成中文的結果，可能有錯誤；重要內容請以真人通譯確認。',
    '────────────────────',
  ];
  for (const b of bs) {
    const t = fmtTime(new Date(Number(b.dataset.time)));
    if (b.classList.contains('me')) {
      const note = b.classList.contains('held') ? '（沒有念給個案聽）' : '';
      lines.push(`[${t}] 輔導人員：${b.querySelector('.src').textContent}${note}`);
    } else {
      lines.push(`[${t}] 個案：${b.querySelector('.dst').textContent}`);
    }
  }
  return { text: lines.join('\n') + '\n', name: `輔導紀錄_${t0.getFullYear()}${pad(t0.getMonth() + 1)}${pad(t0.getDate())}_${pad(t0.getHours())}${pad(t0.getMinutes())}.txt` };
}

els.btnExport.onclick = () => {
  if ((state.pending.size || state.backPending.size) && !confirm('還有翻譯或回譯沒完成，現在匯出的話最後幾則會不完整。\n確定現在匯出？')) return;
  els.exp.showModal();
};
$('expRecord').onclick = () => { els.exp.close(); exportText(buildRecord(), '輔導紀錄'); };
$('expFull').onclick = () => { els.exp.close(); exportText(buildTranscript(), '雙語逐字稿'); };
$('expCancel').onclick = () => els.exp.close();
async function exportText(tr, kind) {
  if (!tr) return;
  log(`匯出${kind}（${tr.text.length} 字）`);
  const file = new File([tr.text], tr.name, { type: 'text/plain' });
  try {
    if (navigator.canShare?.({ files: [file] })) {
      // iPhone 會跳出分享選單：可以「儲存到檔案」、AirDrop 到電腦，或用其他 App 開啟
      await navigator.share({ files: [file], title: tr.name });
      setStatus(`${kind}已送出。內容含個資，請依機關規定保存。`);
      return;
    }
  } catch (e) {
    if (e?.name === 'AbortError') { setStatus('已取消匯出'); return; }
  }
  // 不能分享檔案時：先問過再複製到剪貼簿（剪貼簿可能同步到同一個 Apple ID 的其他裝置）
  if (confirm('這支手機不能直接分享檔案。\n要把逐字稿複製到剪貼簿嗎？\n（剪貼簿可能同步到你其他的 Apple 裝置，貼上後請再複製別的文字蓋掉）')) {
    try { await navigator.clipboard.writeText(tr.text); setStatus('逐字稿已複製，可以貼到備忘錄或文件裡。'); } catch {}
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = tr.name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

function clearConvo() {
  els.convo.innerHTML = '';
  state.pending.clear(); state.backPending.clear();
  recordings.length = 0;
  els.typeIn.value = ''; autoGrow(); clearConfirm(); endKb();
  els.ctText.value = '';
  if (els.confirmThem.open) els.confirmThem.close();
  window.speechSynthesis?.cancel();
  // 測試紀錄裡含對話內容的部分（辨識原文、譯文、回譯等）全部刪掉
  state.log = state.log.filter((l) => !l.sensitive);
  log('已清除對話');
  showEmpty();
}
els.btnClear.onclick = () => {
  if (!confirm('清除畫面上的所有對話？\n清除後無法復原，需要的話請先按「匯出」。')) return;
  clearConvo();
  setStatus('對話已清除');
};
els.optAutoClear.value = localStorage.getItem('autoClear') ?? '30';
els.optAutoClear.onchange = () => localStorage.setItem('autoClear', els.optAutoClear.value);

// ---------- 常用句庫 ----------
const loadJSON = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
let phrases = loadJSON('phrases', null) || structuredClone(DEFAULT_PHRASES);
// 改過句庫的人也要看得到新版加入的分類（刪掉過的分類不會再加回來）
{
  const seen = loadJSON('phrCatsSeen', null) || phrases.map((c) => c.cat);
  let changed = false;
  DEFAULT_PHRASES.forEach((c) => { if (!seen.includes(c.cat)) { seen.push(c.cat); if (!phrases.some((x) => x.cat === c.cat)) { phrases.push(structuredClone(c)); changed = true; } } });
  localStorage.setItem('phrCatsSeen', JSON.stringify(seen));
  if (changed) localStorage.setItem('phrases', JSON.stringify(phrases));
}
let verified = loadJSON('verified', {}); // { 語言: { 中文原句: 通譯確認過的譯文 } }
let phrEditing = false;
const savePhrases = () => localStorage.setItem('phrases', JSON.stringify(phrases));
const saveVerified = () => localStorage.setItem('verified', JSON.stringify(verified));
const verifiedOf = (zh) => verified[state.other.key]?.[zh];
// 內建的已校正譯文（參考 Google 翻譯，尚未經通譯確認）；通譯確認過的譯文優先
const correctedOf = (zh) => CORRECTED[state.other.key]?.[zh];
const officialOf = (zh) => OFFICIAL[state.other.key]?.[zh];
// 從對話收藏的句子：收藏當時回譯確認過的譯文 { 語言: { 中文: 譯文 } }，下次點就直接用，不用再等翻譯
let savedTr = loadJSON('savedTr', {});
const saveSavedTr = () => localStorage.setItem('savedTr', JSON.stringify(savedTr));
const savedOf = (zh) => savedTr[state.other.key]?.[zh];
const FAV_CAT = '⭐ 我的收藏';

// 對話裡「我說的話」旁邊的「☆ 收藏」：存成常用句
function addSaveBtn(b, zh, translated, to) {
  const meta = b.querySelector('.meta');
  const btn = document.createElement('button');
  btn.className = 'fav';
  const inLib = () => phrases.some((c) => c.items.includes(zh));
  const mark = () => { btn.textContent = '★ 已收藏'; btn.disabled = true; };
  btn.textContent = '☆ 收藏成常用句';
  if (inLib()) mark();
  btn.onclick = () => {
    const t = prompt('收藏成常用句（可以先修改；名字、數字可改成「＿＿」當空格，之後點選時再填）\n※ 請勿收藏含個案姓名等個人資料的句子，句庫會一直存在手機裡', zh);
    if (t === null || !t.trim()) return;
    const text = t.trim();
    if (phrases.some((c) => c.items.includes(text))) { mark(); setStatus('這句已經在常用句裡了'); return; }
    let cat = phrases.find((c) => c.cat === FAV_CAT);
    if (!cat) { cat = { cat: FAV_CAT, items: [] }; phrases.unshift(cat); }
    cat.items.push(text);
    savePhrases();
    // 沒改過句子：連這次確認過的譯文一起存；改過或有空格：之後再用機器翻譯
    if (text === zh && !text.includes('＿＿')) { (savedTr[to.key] ||= {})[text] = translated; saveSavedTr(); }
    mark();
    logS(`收藏成常用句：「${text}」${text === zh ? `（含${to.label}譯文）` : ''}`);
    setStatus(`已收藏到常用句的「${FAV_CAT}」`);
  };
  meta.append(btn);
}

function renderPhrases() {
  const L = state.other;
  els.phrList.innerHTML = '';
  els.phrEdit.textContent = phrEditing ? '完成' : '✎ 編輯';
  phrases.forEach((cat, ci) => {
    const h = document.createElement('h3');
    h.textContent = cat.cat;
    if (cat.important) h.classList.add('imp');
    els.phrList.append(h);
    cat.items.forEach((zh, ii) => {
      const row = document.createElement('div');
      row.className = 'phr-row';
      const b = document.createElement('button');
      b.className = 'phr';
      b.textContent = zh;
      const v = verifiedOf(zh);
      const tag = document.createElement('small');
      if (v) { tag.textContent = `✓ ${L.label}譯文已確認`; tag.className = 'ok'; }
      else if (officialOf(zh)) { tag.textContent = `✓ 官方${L.label}譯文（矯正署網站）`; tag.className = 'ok'; }
      else if (savedOf(zh)) { tag.textContent = `✓ 收藏時確認過的${L.label}譯文`; tag.className = 'ok'; }
      else if (correctedOf(zh)) { tag.textContent = `✓ ${L.label}譯文已校正（參考 Google）`; tag.className = 'ok'; }
      else if (NEEDS_REVIEW.has(zh)) { tag.textContent = '⚠ 建議請通譯確認譯文'; tag.className = 'warn'; }
      if (tag.textContent) b.append(tag);
      b.onclick = () => {
        if (phrEditing) {
          const t = prompt('修改這個句子（「＿＿」代表現場要填的空格）\n※ 請勿寫入個案姓名等個人資料，句庫會一直存在手機裡', zh);
          if (t && t.trim() && t.trim() !== zh) { cat.items[ii] = t.trim(); savePhrases(); renderPhrases(); }
          return;
        }
        usePhrase(zh);
      };
      row.append(b);
      if (phrEditing) {
        const del = document.createElement('button');
        del.className = 'phr-del'; del.textContent = '🗑';
        del.onclick = () => { if (confirm(`刪除這句？\n${zh}`)) { cat.items.splice(ii, 1); savePhrases(); renderPhrases(); } };
        row.append(del);
      }
      els.phrList.append(row);
    });
    if (phrEditing) {
      const add = document.createElement('button');
      add.className = 'phr-add'; add.textContent = '＋ 在這一類新增句子';
      add.onclick = () => { const t = prompt(`新增到「${cat.cat}」\n※ 請勿寫入個案姓名等個人資料，句庫會一直存在手機裡`); if (t && t.trim()) { cat.items.push(t.trim()); savePhrases(); renderPhrases(); } };
      els.phrList.append(add);
    }
  });
  if (phrEditing) {
    const reset = document.createElement('button');
    reset.className = 'phr-add'; reset.textContent = '還原成預設句庫（你新增、修改的句子會不見）';
    reset.onclick = () => { if (confirm('確定還原成預設句庫？')) { phrases = structuredClone(DEFAULT_PHRASES); savePhrases(); renderPhrases(); } };
    els.phrList.append(reset);
  }
}

function usePhrase(zh) {
  if (!state.ready || state.busy) return;
  if (state.confirm) { els.typeIn.value = ''; autoGrow(); clearConfirm(); }
  // 每個空格各問一次（逐段組起來；填入的字就算含「＿＿」也不會一直重問）
  const parts = zh.split('＿＿');
  let text = parts[0];
  const filled = parts.length > 1;
  for (let i = 1; i < parts.length; i++) {
    const shown = text + '【＿＿】' + parts.slice(i).join('＿＿');
    const hint = /名字|叫/.test(zh) ? '\n（名字請用英文字母輸入，例如 Wang 或 Anna；中文名字在泰文、越南文常被翻錯）' : '';
    const v = prompt(`請填入空格：\n${shown}${hint}`);
    if (v === null || !v.trim()) return;
    text += v.trim() + parts[i];
  }
  els.phr.close();
  const L = state.other;
  const vi = filled ? null : verifiedOf(zh);
  const vo = filled || vi ? null : officialOf(zh);
  const vs = filled || vi || vo ? null : savedOf(zh);
  const v = filled ? null : (vi || vo || vs || correctedOf(zh));
  logS(`常用句：「${text}」${vi ? '（使用已確認譯文）' : vo ? '（使用官方譯文）' : vs ? '（使用收藏時的譯文）' : v ? '（使用已校正譯文）' : ''}`);
  if (v) {
    const { b, to } = newBubble('me');
    b.querySelector('.src').textContent = text;
    b.querySelector('.dst').textContent = v;
    b.querySelector('.t').textContent = vi ? `常用句・✓ 通譯確認過的${L.label}譯文` : vo ? `常用句・✓ 官方${L.label}譯文（矯正署網站）` : vs ? `常用句・收藏時回譯確認過的${L.label}譯文` : `常用句・已校正的${L.label}譯文（參考 Google，未經通譯確認）`;
    const say = b.querySelector('.say');
    say.hidden = false; say.onclick = () => speak(v, to);
    phraseBubbleExtras(b, { template: zh }, to, v);
    els.main.scrollTop = els.main.scrollHeight;
    if (els.optSpeak.checked) speak(v, to);
    return;
  }
  translateGiven('me', text, '常用句', { phrase: filled ? { template: zh, filled: true } : { template: zh } });
}

// 常用句的翻譯下方：提醒是否經過確認，並可以改成通譯確認過的譯文（之後每次都用這個譯文）
function phraseBubbleExtras(b, phrase, to, current) {
  const meta = b.querySelector('.meta');
  if (!verifiedOf(phrase.template) && NEEDS_REVIEW.has(phrase.template)) {
    const w = document.createElement('div');
    w.className = 'phr-warn';
    w.textContent = '⚠ 這是機器翻譯，這句很重要，建議請通譯確認譯文';
    b.insertBefore(w, meta);
  }
  if (phrase.filled) return; // 有填空的句子不存譯文
  const ed = document.createElement('button');
  ed.textContent = '✎ 修改譯文';
  ed.onclick = () => {
    const t = prompt(`輸入通譯確認過的${to.label}譯文（之後這句都會用這個譯文；清空就恢復用機器翻譯）`, verifiedOf(phrase.template) || current);
    if (t === null) return;
    verified[state.other.key] ||= {};
    if (t.trim()) {
      verified[state.other.key][phrase.template] = t.trim();
      b.querySelector('.dst').textContent = t.trim();
      b.querySelector('.say').onclick = () => speak(t.trim(), to);
      b.querySelector('.t').textContent = `常用句・✓ 通譯確認過的${to.label}譯文`;
      b.querySelector('.phr-warn')?.remove();
      logS(`已存通譯確認譯文（${to.label}）：「${phrase.template}」`);
      const bk = b.querySelector('.back');
      if (bk && !bk.hidden) { // 譯文改了，回譯也重做
        const id = ++state.seq;
        bk.dataset.backId = String(id);
        bk.lastChild.textContent = '回譯中…';
        state.backPending.set(id, { bk, from: ZH });
        worker?.postMessage({ type: 'back', id, text: t.trim(), src: to.nllb, tgt: ZH.nllb });
      }
    } else delete verified[state.other.key][phrase.template];
    saveVerified();
  };
  meta.insertBefore(ed, meta.querySelector('.t'));
}

els.btnPhrases.onclick = () => { phrEditing = false; renderPhrases(); els.phr.showModal(); els.phrList.scrollTop = 0; };
els.phrEdit.onclick = () => { phrEditing = !phrEditing; renderPhrases(); };
$('phrClose').onclick = () => els.phr.close();

// ---------- 朗讀（iPhone 內建語音，離線可用） ----------
let speechUnlocked = false;
function unlockSpeech() {
  // iPhone 規定第一次朗讀要在按按鈕時發生；先在按鈕時念一個聽不到的字，之後自動朗讀才不會被擋
  if (speechUnlocked || !window.speechSynthesis) return;
  const u = new SpeechSynthesisUtterance('嗯');
  u.volume = 0; u.lang = 'zh-TW';
  speechSynthesis.speak(u);
  speechUnlocked = true;
}
document.addEventListener('click', (e) => { if (!e.target.closest?.('#btnMe, #btnThem')) unlockSpeech(); }, { capture: true });
function pickVoice(lang) {
  const vs = speechSynthesis.getVoices();
  const base = lang.split('-')[0];
  return vs.find((v) => v.lang.replace('_', '-') === lang)
    || vs.find((v) => v.lang.toLowerCase().startsWith(base))
    || (base === 'fil' ? vs.find((v) => /^(fil|tl)/i.test(v.lang)) : null);
}
function speak(text, lang) {
  applyAudioSession('朗讀前');
  if (!window.speechSynthesis) { setStatus('這個瀏覽器不支援朗讀'); return; }
  releaseMic();
  const voices = speechSynthesis.getVoices();
  const v = pickVoice(lang.tts);
  if (!v && voices.length) {
    setStatus(`這支手機沒有${lang.label}的朗讀語音，請讓對方看螢幕文字`);
    log(`沒有 ${lang.tts} 語音（共 ${voices.length} 個語音）`);
    return;
  }
  const wasBusy = speechSynthesis.speaking || speechSynthesis.pending;
  if (wasBusy) speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  currentUtterance = u; // 留住參考，避免 iPhone 在念長句時把它回收，導致狀態卡住
  if (v) u.voice = v;
  u.lang = v?.lang || lang.tts;
  u.rate = parseFloat(els.optRate.value);
  u.volume = 1;
  u.onstart = () => setStatus('朗讀中…（沒聲音請檢查側邊靜音鍵和音量）');
  u.onend = () => setStatus('完成');
  u.onerror = (e) => { setStatus(`朗讀失敗（${e.error}），請按「🔊 再念一次」`); log(`朗讀失敗：${e.error}（${u.lang}）`); };
  // iPhone 在 cancel 之後馬上 speak 常常沒聲音：稍等一下再念；期間又有新的朗讀就放棄這次
  const token = ++speakToken;
  // 辨識剛結束就朗讀，iPhone 有時會把麥克風卡住：距離辨識結束至少隔 1.2 秒再念
  const gap = state.srEndedAt ? Math.max(0, 1200 - (performance.now() - state.srEndedAt)) : 0;
  setTimeout(() => { if (token === speakToken) speechSynthesis.speak(u); }, Math.max(wasBusy ? 120 : 0, gap));
  log(`朗讀：${u.lang}，語音：${v ? v.name : '（系統預設）'}`);
}
let currentUtterance = null, speakToken = 0;
// 播放錄音（確認收音是否清楚）
// 只用一個播放用的 AudioContext（iPhone 同時能開的數量有限），連點時先停掉上一段
let playCtx = null, playSrc = null;
function playPcm(pcm) {
  releaseMic();
  playCtx ||= new (window.AudioContext || window.webkitAudioContext)();
  playCtx.resume?.();
  try { playSrc?.stop(); } catch {}
  const buf = playCtx.createBuffer(1, pcm.length, 16000);
  buf.copyToChannel(pcm, 0);
  playSrc = playCtx.createBufferSource();
  playSrc.buffer = buf; playSrc.connect(playCtx.destination); playSrc.start();
}
window.speechSynthesis?.getVoices();
window.speechSynthesis?.addEventListener?.('voiceschanged', () => log(`朗讀語音已載入：${speechSynthesis.getVoices().length} 個`));

// ---------- 設定／測試報告 ----------
$('btnSettings').onclick = async () => {
  els.curModel.textContent = state.ready ? (state.asrMissing.length ? '新版辨識模型還沒下載' : '泰文：泰文專用／其他：通用（較大）') : '尚未載入';
  try {
    const est = await navigator.storage.estimate();
    els.storage.textContent = `${(est.usage / 1e6).toFixed(0)} MB`;
  } catch { els.storage.textContent = '無法取得'; }
  els.report.textContent = buildReport();
  els.dlg.showModal();
};
$('btnClose').onclick = () => els.dlg.close();
$('optReportContent').onchange = () => { els.report.textContent = buildReport(); };
$('btnTestTTS').onclick = () => {
  const samples = { vi: 'Xin chào, tôi có thể giúp gì cho bạn?', th: 'สวัสดีครับ มีอะไรให้ช่วยไหม', id: 'Halo, ada yang bisa saya bantu?', en: 'Hello, how can I help you?', tl: 'Kumusta, paano kita matutulungan?' };
  speak(samples[state.other.key], state.other);
};
$('btnCopy').onclick = async () => {
  try { await navigator.clipboard.writeText(buildReport()); $('btnCopy').textContent = '已複製'; }
  catch { $('btnCopy').textContent = '複製失敗，請長按文字複製'; }
  setTimeout(() => ($('btnCopy').textContent = '複製測試報告'), 2000);
};
$('btnReset').onclick = () => {
  els.dlg.close();
  state.ready = false;
  // 重建背景程式（WebAssembly 的記憶體只會變大、不會縮小，換模型時要整個重來才會釋放）
  startWorker();
  // 清掉「已下載」標記：再按下載時會重新檢查每個檔案，缺的或壞掉的會重新下載
  for (const k of Object.keys(localStorage)) if (k.startsWith('ready:')) localStorage.removeItem(k);
  els.setup.hidden = false;
  els.btnLoad.disabled = false;
  els.loadBox.hidden = true;
  [els.btnMe, els.btnThem, els.btnType, els.btnPhrases].forEach((b) => (b.disabled = true));
  setStatus('請按「下載並載入模型」重新檢查並載入');
  updateNet();
};

function buildReport() {
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const voices = window.speechSynthesis ? speechSynthesis.getVoices() : [];
  const have = [ZH, ...Object.values(LANGS)].map((l) => `${l.label}:${pickVoice(l.tts) ? '有' : '無'}`).join(' ');
  return [
    '離線翻譯 測試報告',
    `裝置：${navigator.userAgent}`,
    `主畫面模式：${standalone ? '是' : '否（在 Safari 分頁中）'}`,
    `WebGPU：${navigator.gpu ? '有' : '無'}`,
    `網路：${navigator.onLine ? '有網路' : '離線'}`,
    `模型：${MT_MODEL} + ${ASR_MODELS.join(' + ')}${state.asrMissing.length ? `（還沒下載：${state.asrMissing.join('、')}）` : ''}`,
    `載入耗時：${state.loadSec ? state.loadSec.toFixed(1) + ' 秒' : '—'}`,
    `朗讀語音（共 ${voices.length} 個）：${have}`,
    `辨識方式：我說中文＝${els.optKbMe.checked ? '鍵盤聽寫' : REC_LABEL[els.optRec.value]}，對方＝${REC_LABEL[els.optRec.value]}（多執行緒：${self.crossOriginIsolated ? '可用' : '不可用'}，加速辨識：${els.optFastAsr.checked ? '開' : '關'}；音訊模式：${navigator.audioSession ? navigator.audioSession.type : '不支援'}；念中文翻譯：${els.optSpeakZh.checked ? '開' : '關'}；麥克風監看：${els.optMicWatch.checked ? '開' : '關'}；麥克風一直開著：${els.optKeepMic.checked ? '開' : '關'}；內建辨識${SR ? '可用' : '不可用'}；這次停用：${Object.keys(state.builtinBroken).join(',') || '無'}）`,
    `對話內容：${$('optReportContent').checked ? '包含（僅限測試用的假資料，真實個案請勿傳出）' : '不包含'}`,
    '— 紀錄 —',
    ...state.log.filter((l) => !l.sensitive || $('optReportContent').checked).map((l) => l.text),
  ].join('\n');
}

// 下載過就自動載入（離線也可以）。
// 但如果上次載入到一半網頁就當掉（手機記憶體不夠），這次不要自動載入，避免一直重複當掉。
const crashedLastTime = localStorage.getItem('loading') === '1';
localStorage.removeItem('loading');
if (crashedLastTime) {
  log('上次載入模型時網頁當掉，這次不自動載入');
  showSetupMsg('warn', '上次載入模型時網頁當掉了，通常是手機記憶體不夠。請先關掉其他 App 和 Safari 分頁，再按下面的按鈕載入。');
} else if (anyReady()) {
  startLoad(true);
}
