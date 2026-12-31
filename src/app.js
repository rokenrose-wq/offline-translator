// 畫面與錄音。AI 運算在 worker.js（背景執行緒）裡。
const ZH = { key: 'zh', label: '中文', whisper: 'chinese', nllb: 'zho_Hant', tts: 'zh-TW' };
const LANGS = {
  vi: { key: 'vi', label: '越南文', whisper: 'vietnamese', nllb: 'vie_Latn', tts: 'vi-VN', native: 'Nói tiếng Việt' },
  th: { key: 'th', label: '泰文', whisper: 'thai', nllb: 'tha_Thai', tts: 'th-TH', native: 'พูดภาษาไทย' },
  id: { key: 'id', label: '印尼文', whisper: 'indonesian', nllb: 'ind_Latn', tts: 'id-ID', native: 'Bicara bahasa Indonesia' },
  en: { key: 'en', label: '英文', whisper: 'english', nllb: 'eng_Latn', tts: 'en-US', native: 'Speak English' },
  tl: { key: 'tl', label: '菲律賓文', whisper: 'tagalog', nllb: 'tgl_Latn', tts: 'fil-PH', native: 'Magsalita sa Filipino' },
};
const MT_MODEL = 'Xenova/nllb-200-distilled-600M';
const MAX_SEC = 30;

const $ = (id) => document.getElementById(id);
const els = {
  net: $('net'), lang: $('lang'), setup: $('setup'), btnLoad: $('btnLoad'), loadBox: $('loadBox'),
  bar: $('bar'), loadText: $('loadText'), setupMsg: $('setupMsg'), convo: $('convo'), main: $('main'),
  status: $('status'), btnMe: $('btnMe'), btnThem: $('btnThem'), themLabel: $('themLabel'),
  themNative: $('themNative'), typeIn: $('typeIn'), btnType: $('btnType'), dlg: $('dlg'),
  report: $('report'), storage: $('storage'), curModel: $('curModel'),
  optSpeak: $('optSpeak'), optRate: $('optRate'),
};

const state = {
  ready: false, busy: false, recording: null, other: LANGS[localStorage.getItem('lang') || 'vi'] || LANGS.vi,
  asrModel: localStorage.getItem('asrModel') || 'onnx-community/whisper-base',
  log: [], loadSec: null, seq: 0, pending: new Map(),
};

function log(line) {
  const t = new Date().toLocaleTimeString('zh-TW', { hour12: false });
  state.log.push(`[${t}] ${line}`);
  if (state.log.length > 200) state.log.shift();
}

// ---------- 語言選單 ----------
for (const l of Object.values(LANGS)) {
  const o = document.createElement('option');
  o.value = l.key; o.textContent = l.label;
  els.lang.appendChild(o);
}
els.lang.value = state.other.key;
els.lang.onchange = () => {
  state.other = LANGS[els.lang.value];
  localStorage.setItem('lang', state.other.key);
  updateLangUI();
};
function updateLangUI() {
  els.themLabel.textContent = `對方說${state.other.label}`;
  els.themNative.textContent = state.other.native;
  els.typeIn.placeholder = `也可以打字翻譯（中文或${state.other.label}）`;
}
updateLangUI();
document.querySelector(`input[name=asr][value="${state.asrModel}"]`)?.click();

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
const worker = new Worker('worker.js', { type: 'module' });
const files = new Map();
let lastLoadArgs = null;

worker.onmessage = (ev) => {
  const m = ev.data;
  if (m.type === 'progress') {
    if (m.total) files.set(m.file, { loaded: m.loaded, total: m.total });
    let loaded = 0, total = 0;
    for (const f of files.values()) { loaded += f.loaded; total += f.total; }
    if (total) {
      const pct = Math.min(100, (loaded / total) * 100);
      els.bar.style.width = pct.toFixed(1) + '%';
      els.loadText.textContent = `${(loaded / 1e6).toFixed(0)} / ${(total / 1e6).toFixed(0)} MB（${pct.toFixed(0)}%）`;
    }
  } else if (m.type === 'stage') {
    if (m.id != null) setStatus(m.text); else els.loadText.textContent = m.text;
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
};
worker.onerror = (e) => {
  log('背景執行緒錯誤：' + (e.message || e));
  showSetupMsg('err', '程式發生錯誤，可能是手機記憶體不足。請關掉其他 App 後重新打開本網頁再試。');
};

function startLoad(offline) {
  const asrModel = document.querySelector('input[name=asr]:checked').value;
  state.asrModel = asrModel;
  lastLoadArgs = { asrModel, mtModel: MT_MODEL, device: 'wasm', offline };
  files.clear();
  els.btnLoad.disabled = true;
  els.loadBox.hidden = false;
  els.setupMsg.innerHTML = '';
  els.loadText.textContent = offline ? '從手機讀取模型…' : '準備下載…';
  log(`開始載入 ${asrModel} + ${MT_MODEL}（${offline ? '離線讀取' : '可下載'}）`);
  state.loadStart = performance.now();
  worker.postMessage({ type: 'load', ...lastLoadArgs });
}

els.btnLoad.onclick = () => {
  if (!navigator.onLine && !readyFlag()) {
    showSetupMsg('warn', '目前沒有網路。第一次一定要在有網路的地方下載模型。');
    return;
  }
  startLoad(!!readyFlag());
};

function readyFlag() {
  const asr = document.querySelector('input[name=asr]:checked').value;
  return localStorage.getItem('ready:' + asr + '|' + MT_MODEL);
}

async function onReady(m) {
  state.ready = true;
  state.loadSec = m.seconds;
  localStorage.setItem('ready:' + state.asrModel + '|' + MT_MODEL, '1');
  localStorage.setItem('asrModel', state.asrModel);
  log(`模型就緒，耗時 ${m.seconds?.toFixed(1)} 秒`);
  els.setup.hidden = true;
  [els.btnMe, els.btnThem, els.btnType].forEach((b) => (b.disabled = false));
  setStatus('準備好了，點下方按鈕開始說話');
  updateNet();
  if (!els.convo.children.length) {
    els.convo.innerHTML = `<div class="empty">點「我說中文」或「對方說${state.other.label}」<br>說完再點一次，就會翻譯並念出來。<br><br>建議一次說一兩句，效果比較好。</div>`;
  }
  try { await navigator.storage?.persist?.(); } catch {}
}

function onError(m) {
  log(`錯誤(${m.where})：${m.message}`);
  if (m.where === 'load') {
    if (m.offline && navigator.onLine) {
      log('離線讀取失敗，改為重新下載');
      startLoad(false);
      return;
    }
    els.btnLoad.disabled = false;
    const oom = /memory|alloc|out of|RangeError/i.test(m.message);
    showSetupMsg('err', oom
      ? '手機記憶體不足，模型載入失敗。請關掉其他 App 後再試；若還是不行，代表網頁版跑不動，需要改用其他做法。'
      : (navigator.onLine ? '載入失敗：' + m.message : '目前沒有網路，而且手機裡還沒有完整的模型。請到有 Wi-Fi 的地方再下載一次。'));
  } else {
    const p = state.pending.get(m.id);
    if (p) { p.bubble.querySelector('.dst').textContent = '（翻譯失敗，請再試一次）'; state.pending.delete(m.id); }
    state.busy = false;
    setStatus('發生錯誤：' + m.message);
    setButtons();
  }
}

function showSetupMsg(kind, text) {
  els.setupMsg.innerHTML = `<div class="notice ${kind}"></div>`;
  els.setupMsg.firstChild.textContent = text;
}

function setStatus(t) { els.status.textContent = t; }
function setButtons() {
  const rec = state.recording;
  els.btnMe.disabled = !state.ready || state.busy || (rec && rec.side !== 'me');
  els.btnThem.disabled = !state.ready || state.busy || (rec && rec.side !== 'them');
  els.btnType.disabled = !state.ready || state.busy;
  els.btnMe.classList.toggle('rec', rec?.side === 'me');
  els.btnThem.classList.toggle('rec', rec?.side === 'them');
  els.btnMe.firstChild.textContent = rec?.side === 'me' ? '說完了，翻譯' : '我說中文';
  els.themLabel.textContent = rec?.side === 'them' ? '說完了，翻譯' : `對方說${state.other.label}`;
}

// ---------- 錄音（直接取 PCM，再轉成 16kHz 給 Whisper） ----------
let audioCtx = null;
let micStream = null;

async function getMic() {
  if (micStream && micStream.getAudioTracks().some((t) => t.readyState === 'live')) return micStream;
  micStream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  return micStream;
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden && micStream && !state.recording) {
    micStream.getTracks().forEach((t) => t.stop());
    micStream = null;
  }
});

async function startRec(side) {
  unlockSpeech();
  audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state !== 'running') await audioCtx.resume();
  let stream;
  try { stream = await getMic(); } catch (e) {
    setStatus('無法使用麥克風：請到「設定 > Safari > 麥克風」允許');
    log('麥克風錯誤：' + e);
    return;
  }
  const src = audioCtx.createMediaStreamSource(stream);
  const proc = audioCtx.createScriptProcessor(4096, 1, 1);
  const chunks = [];
  proc.onaudioprocess = (e) => chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
  src.connect(proc);
  proc.connect(audioCtx.destination);
  const started = performance.now();
  const timer = setInterval(() => {
    const s = (performance.now() - started) / 1000;
    setStatus(`錄音中… ${s.toFixed(0)} 秒（最多 ${MAX_SEC} 秒）`);
    if (s >= MAX_SEC) stopRec();
  }, 250);
  state.recording = { side, src, proc, chunks, timer, rate: audioCtx.sampleRate };
  setButtons();
  setStatus('錄音中…');
}

async function stopRec() {
  const r = state.recording;
  if (!r) return;
  state.recording = null;
  clearInterval(r.timer);
  r.src.disconnect(); r.proc.disconnect();
  const len = r.chunks.reduce((a, c) => a + c.length, 0);
  const pcm = new Float32Array(len);
  let off = 0;
  for (const c of r.chunks) { pcm.set(c, off); off += c.length; }
  if (len / r.rate < 0.4) { setStatus('太短了，請按一下後再說話'); setButtons(); return; }
  const audio = await resample(pcm, r.rate, 16000);
  translateAudio(r.side, audio, len / r.rate);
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

function onTalk(side) {
  if (!state.ready || state.busy) return;
  if (state.recording) { if (state.recording.side === side) stopRec(); return; }
  startRec(side);
}
els.btnMe.onclick = () => onTalk('me');
els.btnThem.onclick = () => onTalk('them');

// ---------- 翻譯 ----------
function newBubble(side) {
  const empty = els.convo.querySelector('.empty');
  if (empty) empty.remove();
  const b = document.createElement('div');
  b.className = 'bubble ' + side;
  const from = side === 'me' ? ZH : state.other;
  const to = side === 'me' ? state.other : ZH;
  b.innerHTML = `<div class="who"></div><div class="src">…</div><div class="dst">…</div><div class="meta"><button hidden>🔊 再念一次</button><span class="t"></span></div>`;
  b.querySelector('.who').textContent = `${from.label} → ${to.label}`;
  els.convo.appendChild(b);
  els.main.scrollTop = els.main.scrollHeight;
  return { b, from, to };
}

function translateAudio(side, audio, sec) {
  const { b, from, to } = newBubble(side);
  const id = ++state.seq;
  state.pending.set(id, { bubble: b, from, to, sec, t0: performance.now() });
  state.busy = true; setButtons();
  setStatus('處理中…');
  worker.postMessage({ type: 'run', id, audio, from, to }, [audio.buffer]);
}

function translateText(text) {
  // 有中文字就當成中文，否則當成對方語言
  const isZh = /[\u3400-\u9fff]/.test(text);
  const side = isZh ? 'me' : 'them';
  const { b, from, to } = newBubble(side);
  const id = ++state.seq;
  b.querySelector('.src').textContent = text;
  state.pending.set(id, { bubble: b, from, to, sec: 0, t0: performance.now() });
  state.busy = true; setButtons();
  setStatus('翻譯中…');
  worker.postMessage({ type: 'run', id, text, from, to });
}
els.btnType.onclick = () => {
  const t = els.typeIn.value.trim();
  if (!t || !state.ready || state.busy) return;
  els.typeIn.value = '';
  els.typeIn.blur();
  translateText(t);
};
els.typeIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') els.btnType.click(); });

function onResult(m) {
  const p = state.pending.get(m.id);
  state.pending.delete(m.id);
  state.busy = false; setButtons();
  if (!p) return;
  const { bubble: b, to, sec } = p;
  if (!m.heard) {
    b.querySelector('.src').textContent = '（沒聽清楚）';
    b.querySelector('.dst').textContent = '請靠近手機再說一次';
    setStatus('沒聽到內容，請再試一次');
    return;
  }
  b.querySelector('.src').textContent = m.heard;
  b.querySelector('.dst').textContent = m.translated;
  b.querySelector('.t').textContent = (sec ? `辨識 ${m.asrSec.toFixed(1)} 秒・` : '') + `翻譯 ${m.mtSec.toFixed(1)} 秒`;
  const btn = b.querySelector('button');
  btn.hidden = false;
  btn.onclick = () => speak(m.translated, to);
  els.main.scrollTop = els.main.scrollHeight;
  log(`${p.from.label}→${to.label}｜錄音 ${sec.toFixed(1)}s｜辨識 ${m.asrSec.toFixed(1)}s｜翻譯 ${m.mtSec.toFixed(1)}s｜「${m.heard}」→「${m.translated}」`);
  setStatus('完成');
  if (els.optSpeak.checked) speak(m.translated, to);
}

// ---------- 朗讀（iPhone 內建語音，離線可用） ----------
let speechUnlocked = false;
function unlockSpeech() {
  if (speechUnlocked || !window.speechSynthesis) return;
  const u = new SpeechSynthesisUtterance(' ');
  u.volume = 0;
  speechSynthesis.speak(u);
  speechUnlocked = true;
}
function pickVoice(lang) {
  const vs = speechSynthesis.getVoices();
  const base = lang.split('-')[0];
  return vs.find((v) => v.lang.replace('_', '-') === lang)
    || vs.find((v) => v.lang.toLowerCase().startsWith(base))
    || (base === 'fil' ? vs.find((v) => /^(fil|tl)/i.test(v.lang)) : null);
}
function speak(text, lang) {
  if (!window.speechSynthesis) return;
  const v = pickVoice(lang.tts);
  if (!v) {
    setStatus(`這支手機沒有${lang.label}的朗讀語音，請讓對方看螢幕文字`);
    return;
  }
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.voice = v; u.lang = v.lang; u.rate = parseFloat(els.optRate.value);
  speechSynthesis.speak(u);
}
speechSynthesis?.getVoices();

// ---------- 設定／測試報告 ----------
$('btnSettings').onclick = async () => {
  els.curModel.textContent = state.ready ? state.asrModel.split('/')[1] : '尚未載入';
  try {
    const est = await navigator.storage.estimate();
    els.storage.textContent = `${(est.usage / 1e6).toFixed(0)} MB`;
  } catch { els.storage.textContent = '無法取得'; }
  els.report.textContent = buildReport();
  els.dlg.showModal();
};
$('btnClose').onclick = () => els.dlg.close();
$('btnCopy').onclick = async () => {
  try { await navigator.clipboard.writeText(buildReport()); $('btnCopy').textContent = '已複製'; }
  catch { $('btnCopy').textContent = '複製失敗，請長按文字複製'; }
  setTimeout(() => ($('btnCopy').textContent = '複製測試報告'), 2000);
};
$('btnReset').onclick = () => {
  els.dlg.close();
  state.ready = false;
  els.setup.hidden = false;
  els.btnLoad.disabled = false;
  els.loadBox.hidden = true;
  [els.btnMe, els.btnThem, els.btnType].forEach((b) => (b.disabled = true));
  setStatus('請選擇模型後重新載入');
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
    `模型：${state.asrModel} + ${MT_MODEL}`,
    `載入耗時：${state.loadSec ? state.loadSec.toFixed(1) + ' 秒' : '—'}`,
    `朗讀語音（共 ${voices.length} 個）：${have}`,
    '— 紀錄 —',
    ...state.log,
  ].join('\n');
}

// 下載過就自動載入（離線也可以）
if (localStorage.getItem('ready:' + state.asrModel + '|' + MT_MODEL)) {
  startLoad(true);
}
