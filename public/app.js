const STAGE_BASE_HEIGHT = 360;
const EXPORT_BASE_HEIGHT = 720;
const PREVIEW_SCALE = STAGE_BASE_HEIGHT / EXPORT_BASE_HEIGHT;

const FONT_CSS_MAP = {
  gothic_bold: { family: '"Hiragino Kaku Gothic ProN", "Yu Gothic", "Meiryo", sans-serif', weight: '700' },
  gothic: { family: '"Hiragino Kaku Gothic ProN", "Yu Gothic", "Meiryo", sans-serif', weight: '400' },
  mincho: { family: '"Hiragino Mincho ProN", "Yu Mincho", "MS PMincho", serif', weight: '500' },
  maru: { family: '"Hiragino Maru Gothic ProN", "Arial Rounded MT Bold", "Meiryo", sans-serif', weight: '500' }
};

const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
const waveformCache = new Map();

async function loadWaveformBuffer(url) {
  if (waveformCache.has(url)) return waveformCache.get(url);
  try {
    const res = await fetch(url);
    const audioBuf = await audioCtx.decodeAudioData(await res.arrayBuffer());
    waveformCache.set(url, audioBuf);
    return audioBuf;
  } catch { return null; }
}

function drawWaveformCanvas(canvas, audioBuffer, inPoint, outPoint, color) {
  if (!audioBuffer) return;
  const width = Math.max(10, Math.floor(canvas.width || 200));
  const height = Math.max(10, Math.floor(canvas.height || 34));
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = color;
  const data = audioBuffer.getChannelData(0);
  const sr = audioBuffer.sampleRate;
  const s0 = Math.max(0, Math.floor(inPoint * sr));
  const s1 = Math.min(data.length, Math.floor(outPoint * sr));
  const step = Math.max(1, Math.floor(Math.max(1, s1 - s0) / width));
  const mid = height / 2;
  for (let x = 0; x < width; x++) {
    let min = 1, max = -1;
    const base = s0 + x * step;
    for (let j = 0; j < step && base + j < s1; j++) {
      const v = data[base + j];
      if (v < min) min = v;
      if (v > max) max = v;
    }
    const bh = Math.max(1, (max - min) * mid * 0.9);
    ctx.fillRect(x, mid - bh / 2, 1, bh);
  }
}

const state = {
  aspectRatio: '16:9', media: [], timeline: [], texts: [], overlays: [], effects: [], bgms: [],
  selected: null, tool: 'select', pixelsPerSec: 60, playheadTime: 0,
  isPlaying: false, rafId: null, lastFrameTime: 0,
  history: [], historyIndex: -1
};
const bgmAudioEls = new Map();

function snapshot() {
  return JSON.stringify({ timeline: state.timeline, texts: state.texts, overlays: state.overlays, effects: state.effects, bgms: state.bgms });
}
function pushHistory() {
  const snap = snapshot();
  if (state.history[state.historyIndex] === snap) return;
  state.history = state.history.slice(0, state.historyIndex + 1);
  state.history.push(snap);
  if (state.history.length > 50) state.history.shift();
  state.historyIndex = state.history.length - 1;
  updateHistoryButtons();
}
function undo() { if (state.historyIndex > 0) { state.historyIndex--; applySnapshot(state.history[state.historyIndex]); } }
function redo() { if (state.historyIndex < state.history.length - 1) { state.historyIndex++; applySnapshot(state.history[state.historyIndex]); } }
function applySnapshot(s) {
  const d = JSON.parse(s);
  state.timeline = d.timeline || []; state.texts = d.texts || [];
  state.overlays = d.overlays || []; state.effects = d.effects || []; state.bgms = d.bgms || [];
  updateHistoryButtons(); renderAll(); syncMediaPreview();
}
function updateHistoryButtons() {
  el.undoBtn.disabled = state.historyIndex <= 0;
  el.redoBtn.disabled = state.historyIndex >= state.history.length - 1;
}

const el = {
  fileInput: document.getElementById('fileInput'), dropZone: document.getElementById('dropZone'),
  mediaList: document.getElementById('mediaList'), videoStage: document.getElementById('videoStage'),
  previewVideo: document.getElementById('previewVideo'),
  compositeOverlayLayer: document.getElementById('compositeOverlayLayer'),
  viewerPlaceholder: document.getElementById('viewerPlaceholder'),
  timecodeDisplay: document.getElementById('timecodeDisplay'),
  totalDurationDisplay: document.getElementById('totalDurationDisplay'),
  playPauseBtn: document.getElementById('playPauseBtn'), prevBtn: document.getElementById('prevBtn'),
  ruler: document.getElementById('ruler'), textTrack: document.getElementById('textTrack'),
  overlayTrack: document.getElementById('overlayTrack'), magneticTrack: document.getElementById('magneticTrack'),
  bgmTrack: document.getElementById('bgmTrack'),
  timelineScroll: document.getElementById('timelineScroll'),
  timelineTrackWrap: document.getElementById('timelineTrackWrap'),
  playhead: document.getElementById('playhead'), zoomSlider: document.getElementById('zoomSlider'),
  toolSelect: document.getElementById('toolSelect'), toolBlade: document.getElementById('toolBlade'),
  detachAudioBtn: document.getElementById('detachAudioBtn'),
  transcribeBtn: document.getElementById('transcribeBtn'),
  transcribeModal: document.getElementById('transcribeModal'),
  asrLanguage: document.getElementById('asrLanguage'),
  asrModel: document.getElementById('asrModel'),
  asrStatus: document.getElementById('asrStatus'),
  runTranscribeBtn: document.getElementById('runTranscribeBtn'),
  closeTranscribeBtn: document.getElementById('closeTranscribeBtn'),
  proxyToggle: document.getElementById('proxyToggle'), snapToggle: document.getElementById('snapToggle'),
  addTextBtn: document.getElementById('addTextBtn'),
  addEffectBtn: document.getElementById('addEffectBtn'),
  effectTrack: document.getElementById('effectTrack'),
  resolutionSelect: document.getElementById('resolutionSelect'), formatSelect: document.getElementById('formatSelect'),
  undoBtn: document.getElementById('undoBtn'), redoBtn: document.getElementById('redoBtn'),
  infoBtn: document.getElementById('infoBtn'), infoModal: document.getElementById('infoModal'),
  infoContent: document.getElementById('infoContent'), closeInfoBtn: document.getElementById('closeInfoBtn'),
  saveProjectZipBtn: document.getElementById('saveProjectZipBtn'),
  loadProjectZipInput: document.getElementById('loadProjectZipInput'),
  storageBtn: document.getElementById('storageBtn'), storageModal: document.getElementById('storageModal'),
  storageStats: document.getElementById('storageStats'), closeStorageBtn: document.getElementById('closeStorageBtn'),
  exportBtn: document.getElementById('exportBtn'), inspEmpty: document.getElementById('inspectorEmpty'),
  inspForm: document.getElementById('inspectorForm'), exportModal: document.getElementById('exportModal'),
  modalTitle: document.getElementById('modalTitle'), modalDesc: document.getElementById('modalDesc'),
  progressBar: document.getElementById('progressBar'), progressText: document.getElementById('progressText'),
  modalActions: document.getElementById('modalActions'), downloadLink: document.getElementById('downloadLink'),
  closeModalBtn: document.getElementById('closeModalBtn'),
  exportEncoder: document.getElementById('exportEncoder'),
  exportSettingsModal: document.getElementById('exportSettingsModal'),
  closeExportSettingsBtn: document.getElementById('closeExportSettingsBtn'),
  cancelExportSettingsBtn: document.getElementById('cancelExportSettingsBtn'),
  confirmExportBtn: document.getElementById('confirmExportBtn'),
  cancelExportBtn: document.getElementById('cancelExportBtn'),
  exportCancelWrap: document.getElementById('exportCancelWrap'),
  aspectRatioSelect: document.getElementById('aspectRatioSelect'),
  outputsHistoryBtn: document.getElementById('outputsHistoryBtn'),
  exportPreviewModal: document.getElementById('exportPreviewModal'),
  exportPreviewVideo: document.getElementById('exportPreviewVideo'),
  exportPreviewInfo: document.getElementById('exportPreviewInfo'),
  exportDownloadLink: document.getElementById('exportDownloadLink'),
  closeExportPreviewBtn: document.getElementById('closeExportPreviewBtn'),
  outputsHistoryModal: document.getElementById('outputsHistoryModal'),
  outputsHistoryList: document.getElementById('outputsHistoryList'),
  closeOutputsHistoryBtn: document.getElementById('closeOutputsHistoryBtn'),
  globalLoadingOverlay: document.getElementById('globalLoadingOverlay'),
  loadingTitle: document.getElementById('loadingTitle'),
  loadingDetail: document.getElementById('loadingDetail'),
  loadingElapsed: document.getElementById('loadingElapsed')
};


// ============================================================
// 共通処理中インジケータ（スピナー＋経過秒数）
// ============================================================
let loadingTimer = null;
let loadingStartedAt = 0;

function showLoading(title = '処理中です...', detail = 'そのまましばらくお待ちください。') {
  el.loadingTitle.textContent = title;
  el.loadingDetail.textContent = detail;
  el.loadingElapsed.textContent = '経過時間: 0秒';
  el.globalLoadingOverlay.classList.remove('hidden');
  loadingStartedAt = Date.now();
  if (loadingTimer) clearInterval(loadingTimer);
  loadingTimer = setInterval(() => {
    const sec = Math.floor((Date.now() - loadingStartedAt) / 1000);
    el.loadingElapsed.textContent = `経過時間: ${sec}秒`;
  }, 500);
}

function updateLoading(title, detail) {
  if (title !== undefined) el.loadingTitle.textContent = title;
  if (detail !== undefined) el.loadingDetail.textContent = detail;
}

function hideLoading() {
  if (loadingTimer) { clearInterval(loadingTimer); loadingTimer = null; }
  el.globalLoadingOverlay.classList.add('hidden');
}

const fmtTime = (sec) => {
  const s = Math.max(0, sec);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${(s % 60).toFixed(2).padStart(5, '0')}`;
};
const fmtBytes = (b) => {
  if (!b) return '0 B';
  const k = 1024, sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(b) / Math.log(k));
  return `${(b / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
};

const clipEffectiveDuration = (c) => (c.outPoint - c.inPoint) / (c.speed || 1);
const getTotalDuration = () => state.timeline.reduce((sum, c) => sum + clipEffectiveDuration(c), 0);

function getClipStartOnTimeline(uid) {
  let cursor = 0;
  for (const c of state.timeline) {
    if (c.uid === uid) return cursor;
    cursor += clipEffectiveDuration(c);
  }
  return 0;
}

function getNextZIndex() {
  const all = [
    ...state.overlays.map(o => Number(o.zIndex ?? 1)),
    ...state.effects.map(ef => Number(ef.zIndex ?? 5)),
    ...state.texts.map(t => Number(t.zIndex ?? 10))
  ];
  return all.length ? Math.max(...all) + 1 : 1;
}

function getSnapPoints() {
  const pts = [0, state.playheadTime];
  let cursor = 0;
  state.timeline.forEach(c => { pts.push(cursor); cursor += clipEffectiveDuration(c); pts.push(cursor); });
  return pts;
}
function snapTime(t) {
  if (!el.snapToggle.checked) return Math.max(0, Math.round(t * 20) / 20);
  const threshold = 10 / state.pixelsPerSec;
  for (const p of getSnapPoints()) { if (Math.abs(t - p) <= threshold) return p; }
  return Math.max(0, Math.round(t * 20) / 20);
}
function locateAtTime(t) {
  let cursor = 0;
  for (let i = 0; i < state.timeline.length; i++) {
    const c = state.timeline[i];
    const dur = clipEffectiveDuration(c);
    if (t >= cursor && t <= cursor + dur) return { index: i, clip: c, startOnTimeline: cursor, offset: (t - cursor) * c.speed };
    cursor += dur;
  }
  return null;
}

// 使い方・アプリ諸元モーダル（外部テキストファイル app-info.txt を取得）
let appInfoLoaded = false;
el.infoBtn.onclick = async () => {
  el.infoModal.classList.remove('hidden');
  if (!appInfoLoaded) {
    try {
      const res = await fetch('/app-info.txt');
      if (!res.ok) throw new Error('ファイルの読み込みに失敗しました');
      el.infoContent.textContent = await res.text();
      appInfoLoaded = true;
    } catch (err) {
      el.infoContent.textContent = 'ガイドファイル (app-info.txt) を読み込めませんでした。\n' + err.message;
    }
  }
};
el.closeInfoBtn.onclick = () => el.infoModal.classList.add('hidden');
el.infoModal.onclick = (e) => { if (e.target === el.infoModal) el.infoModal.classList.add('hidden'); };

// プロジェクト丸ごとZIP保存
el.saveProjectZipBtn.onclick = async () => {
  if (!state.media.length && !state.timeline.length && !state.texts.length) {
    return alert('保存する素材やタイムラインがありません。');
  }
  const origLabel = el.saveProjectZipBtn.textContent;
  el.saveProjectZipBtn.disabled = true;
  el.saveProjectZipBtn.textContent = '圧縮中...';
  showLoading('プロジェクトを保存しています...', '全レイヤーと素材ファイルをZIPに圧縮しています。');
  try {
    const res = await fetch('/api/project/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        version: '2.9.0',
        media: state.media, timeline: state.timeline,
        texts: state.texts, overlays: state.overlays, effects: state.effects, bgms: state.bgms
      })
    });
    if (!res.ok) throw new Error('保存に失敗しました');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `movie_editor_project_${Date.now()}.zip`; a.click();
    URL.revokeObjectURL(url);
  } catch (err) {
    alert(err.message);
  } finally {
    el.saveProjectZipBtn.disabled = false;
    el.saveProjectZipBtn.textContent = origLabel;
    hideLoading();
  }
};

// プロジェクト丸ごとZIP読込
el.loadProjectZipInput.onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const fd = new FormData();
  fd.append('projectZip', file);
  showLoading('プロジェクトを読み込んでいます...', 'ZIPを展開し、素材・サムネイル・軽量プロキシを復元しています。');
  try {
    const res = await fetch('/api/project/load', { method: 'POST', body: fd });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '読込に失敗しました');
    const p = data.project;
    state.media = p.media || [];
    state.timeline = p.timeline || [];
    state.texts = p.texts || [];
    state.overlays = p.overlays || [];
    state.effects = p.effects || [];
    state.bgms = p.bgms || [];
    state.selected = null;
    state.playheadTime = 0;
    bgmAudioEls.clear();
    renderMediaList();
    state.media.forEach(m => { if (m.hasAudio) loadWaveformBuffer(m.url).then(() => renderTimeline()); });
    pushHistory(); renderAll(); syncMediaPreview();
    alert('プロジェクトを完全に復元しました！');
  } catch (err) {
    alert(err.message);
  } finally {
    e.target.value = '';
    hideLoading();
  }
};

// 動画クリップから音声だけを分離
function detachAudioFromSelected() {
  if (!state.selected || state.selected.type !== 'video') {
    return alert('タイムラインで「動画クリップ」を選択してから押してください。');
  }
  const clip = state.timeline.find(c => c.uid === state.selected.uid);
  if (!clip) return;
  if (!clip.hasAudio) return alert('この動画には音声トラックが含まれていません。');
  if (clip.audioDetached) return alert('この動画の音声はすでに分離されています。');

  const startPos = getClipStartOnTimeline(clip.uid);
  clip.audioDetached = true;

  const detached = {
    uid: `bgm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    filename: clip.filename,
    originalName: `[分離音声] ${clip.originalName}`,
    url: clip.url, sourceDuration: clip.sourceDuration,
    start: startPos, inPoint: clip.inPoint, outPoint: clip.outPoint,
    volume: clip.volume ?? 1, fadeIn: 0, fadeOut: 0, isDetached: true
  };
  state.bgms.push(detached);
  state.selected = { type: 'bgm', uid: detached.uid };
  pushHistory(); renderAll(); syncMediaPreview();
}

async function uploadFiles(files) {
  const list = Array.from(files || []);
  if (!list.length) return;
  showLoading('素材を読み込んでいます...', `0 / ${list.length} 件`);
  try {
    for (let i = 0; i < list.length; i++) {
      const file = list[i];
      updateLoading(
        `素材を読み込んでいます... (${i + 1} / ${list.length})`,
        `${file.name}\n※高画質動画は軽量プロキシ(720p)を自動生成するため少し時間がかかります`
      );
      const fd = new FormData(); fd.append('file', file);
      const res = await fetch('/api/upload', { method: 'POST', body: fd });
      const data = await res.json();
      if (res.ok) {
        state.media.push(data);
        if (data.hasAudio) loadWaveformBuffer(data.url).then(() => renderTimeline());
        renderMediaList();
      } else {
        alert(data.error || 'アップロード失敗');
      }
    }
  } finally {
    hideLoading();
  }
}

function addMediaToTimeline(item) {
  const uid = `${item.kind}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  if (item.kind === 'image') {
    state.overlays.push({
      uid, filename: item.filename, originalName: item.originalName, url: item.url,
      start: state.playheadTime, duration: 5, x: 50, y: 50, scale: 25, opacity: 1,
      zIndex: getNextZIndex()
    });
    state.selected = { type: 'overlay', uid };
  } else if (item.kind === 'audio') {
    state.bgms.push({
      uid, filename: item.filename, originalName: item.originalName, url: item.url,
      sourceDuration: item.duration, start: state.playheadTime, inPoint: 0, outPoint: item.duration,
      volume: 0.4, fadeIn: 0.5, fadeOut: 1.0, isDetached: false
    });
    state.selected = { type: 'bgm', uid };
  } else {
    state.timeline.push({
      uid, filename: item.filename, originalName: item.originalName,
      url: item.url, proxyUrl: item.proxyUrl || null,
      thumbnails: item.thumbnails || [], sourceDuration: item.duration, hasAudio: item.hasAudio,
      audioDetached: false, inPoint: 0, outPoint: item.duration, volume: 1, speed: 1,
      brightness: 0, contrast: 1, saturation: 1, transition: 'none', rotate: 0
    });
    state.selected = { type: 'video', uid };
  }
  pushHistory(); renderAll(); syncMediaPreview();
}


const EFFECT_LABEL_MAP = {
  mosaic: 'モザイク',
  blur: 'ぼかし',
  solid: '黒塗り/色ボックス',
  darken: '暗くする',
  invert: '色反転'
};


// ============================================================
// キーフレーム補間ヘルパー（プレビュー用）
// ============================================================
function interpolateKeyframes(item, localT) {
  const kfs = item.keyframes;
  if (!Array.isArray(kfs) || kfs.length < 2) {
    return {
      x: item.x ?? 50,
      y: item.y ?? 50,
      w: item.w,
      h: item.h,
      opacity: item.opacity ?? 1
    };
  }
  const sorted = [...kfs].sort((a, b) => a.time - b.time);
  if (localT <= sorted[0].time) return { ...item, ...sorted[0] };
  if (localT >= sorted[sorted.length - 1].time) return { ...item, ...sorted[sorted.length - 1] };

  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (localT >= a.time && localT <= b.time) {
      const p = (localT - a.time) / Math.max(0.0001, b.time - a.time);
      const lerp = (va, vb, def) => {
        const na = va ?? def, nb = vb ?? def;
        return na + (nb - na) * p;
      };
      return {
        x: lerp(a.x, b.x, item.x ?? 50),
        y: lerp(a.y, b.y, item.y ?? 50),
        w: lerp(a.w, b.w, item.w ?? 25),
        h: lerp(a.h, b.h, item.h ?? 20),
        opacity: lerp(a.opacity, b.opacity, item.opacity ?? 1)
      };
    }
  }
  return { x: item.x ?? 50, y: item.y ?? 50, w: item.w, h: item.h, opacity: item.opacity ?? 1 };
}

function recordKeyframe(item) {
  if (!Array.isArray(item.keyframes)) item.keyframes = [];
  const localT = Math.max(0, Math.min(item.duration, Math.round((state.playheadTime - item.start) * 20) / 20));
  const kf = { time: localT, x: Math.round(item.x ?? 50), y: Math.round(item.y ?? 50) };
  if (item.w !== undefined) kf.w = Math.round(item.w);
  if (item.h !== undefined) kf.h = Math.round(item.h);
  const existingIdx = item.keyframes.findIndex(k => Math.abs(k.time - localT) < 0.08);
  if (existingIdx >= 0) item.keyframes[existingIdx] = kf;
  else item.keyframes.push(kf);
  item.keyframes.sort((a, b) => a.time - b.time);
  pushHistory();
  renderInspector();
  renderOverlaysPreview();
}

function buildKeyframeUIHtml(item) {
  const kfs = Array.isArray(item.keyframes) ? item.keyframes : [];
  const rows = kfs.map((k, idx) =>
    `<div class="kf-row"><span>◆ ${k.time.toFixed(1)}秒 (X:${Math.round(k.x)}% Y:${Math.round(k.y)}%)</span><button type="button" class="kf-del" data-kf-idx="${idx}">×</button></div>`
  ).join('');
  return `
    <div class="kf-box">
      <div class="kf-title">◆ 時間経過アニメーション（キーフレーム）</div>
      <div class="layer-btns">
        <button id="kfAddBtn" type="button" class="btn btn-secondary">現在位置を記録</button>
        <button id="kfClearBtn" type="button" class="btn btn-secondary">すべて解除</button>
      </div>
      <div class="kf-list">${rows || '<span>まだキーフレームがありません（2点以上記録すると自動で動きます）</span>'}</div>
    </div>
  `;
}

function bindKeyframeEvents(item) {
  const addBtn = document.getElementById('kfAddBtn');
  const clearBtn = document.getElementById('kfClearBtn');
  if (addBtn) addBtn.onclick = () => recordKeyframe(item);
  if (clearBtn) clearBtn.onclick = () => { item.keyframes = []; pushHistory(); renderInspector(); renderOverlaysPreview(); };
  document.querySelectorAll('.kf-del').forEach(btn => {
    btn.onclick = () => {
      const idx = Number(btn.dataset.kfIdx);
      item.keyframes.splice(idx, 1);
      pushHistory(); renderInspector(); renderOverlaysPreview();
    };
  });
}

function addEffectLayer() {
  const item = {
    uid: `ef_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    effectType: 'mosaic',
    start: state.playheadTime,
    duration: 3.0,
    x: 50,
    y: 50,
    w: 25,
    h: 22,
    strength: 14,
    color: '#000000',
    opacity: 0.9,
    zIndex: getNextZIndex()
  };
  state.effects.push(item);
  state.selected = { type: 'effect', uid: item.uid };
  pushHistory();
  renderAll();
  renderOverlaysPreview();
}

function addTextOverlay() {
  const item = {
    uid: `txt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    text: `テロップ ${state.texts.length + 1}`, fontFamily: 'gothic_bold',
    start: state.playheadTime, duration: 3, fontSize: 42, color: '#ffffff',
    x: 50, y: 86, boxOpacity: 0.55, outlineWidth: 2, outlineColor: '#000000',
    shadow: true, fadeDuration: 0.3,
    zIndex: getNextZIndex()
  };
  state.texts.push(item);
  state.selected = { type: 'text', uid: item.uid };
  pushHistory(); renderAll(); renderOverlaysPreview();
}

async function deleteMediaItem(item) {
  const usedInTimeline =
    state.timeline.some(c => c.filename === item.filename) ||
    state.overlays.some(o => o.filename === item.filename) ||
    state.bgms.some(b => b.filename === item.filename);

  const msg = usedInTimeline
    ? `「${item.originalName}」を素材ライブラリから削除しますか？\n※タイムラインに配置中の該当クリップもあわせて削除されます。`
    : `「${item.originalName}」を素材ライブラリから削除しますか？`;

  if (!confirm(msg)) return;

  try {
    showLoading('素材を削除しています...', item.originalName); await fetch(`/api/media/${encodeURIComponent(item.filename)}`, { method: 'DELETE' });
  } catch (err) {
    console.warn('Server delete warning:', err);
  } finally {
    hideLoading();
  }

  // ライブラリおよびタイムラインから該当素材を削除
  state.media = state.media.filter(m => m.id !== item.id);
  state.timeline = state.timeline.filter(c => c.filename !== item.filename);
  state.overlays = state.overlays.filter(o => o.filename !== item.filename);
  state.bgms = state.bgms.filter(b => b.filename !== item.filename);

  if (state.selected) {
    const exists =
      (state.selected.type === 'video' && state.timeline.some(c => c.uid === state.selected.uid)) ||
      (state.selected.type === 'overlay' && state.overlays.some(o => o.uid === state.selected.uid)) ||
      (state.selected.type === 'bgm' && state.bgms.some(b => b.uid === state.selected.uid)) ||
      (state.selected.type === 'text' && state.texts.some(t => t.uid === state.selected.uid));
    if (!exists) state.selected = null;
  }

  waveformCache.delete(item.url);
  renderMediaList();
  pushHistory();
  renderAll();
  renderOverlaysPreview();
  syncMediaPreview();
}

function renderMediaList() {
  el.mediaList.innerHTML = '';
  state.media.forEach(item => {
    const div = document.createElement('div'); div.className = 'media-item'; div.draggable = true;
    const tagLabel = item.kind === 'audio' ? '音声' : (item.kind === 'image' ? '画像' : '動画');
    const proxyBadge = item.proxyUrl ? `<span class="proxy-badge">軽量化済</span>` : '';
    div.innerHTML = `
      <div class="media-item-title">${item.originalName}</div>
      <div class="media-item-meta">
        <span><span class="kind-tag ${item.kind}">${tagLabel}</span>${proxyBadge} ${item.kind === 'image' ? '' : fmtTime(item.duration)}</span>
        <div class="media-item-actions">
          <button class="add-mini-btn">＋ 追加</button>
          <button class="del-mini-btn" title="この素材を削除">削除</button>
        </div>
      </div>`;
    div.querySelector('.add-mini-btn').onclick = () => addMediaToTimeline(item);
    div.querySelector('.del-mini-btn').onclick = (e) => {
      e.stopPropagation();
      deleteMediaItem(item);
    };
    div.ondragstart = (e) => e.dataTransfer.setData('mediaId', item.id);
    el.mediaList.appendChild(div);
  });
}

function attachHorizontalMoveHandler(node, item, type) {
  node.onmousedown = (e) => {
    if (e.button !== 0) return; e.stopPropagation();
    const startX = e.clientX, origStart = item.start; let moved = false;
    node.classList.add('dragging');
    const onMove = (ev) => {
      const dx = ev.clientX - startX;
      if (Math.abs(dx) > 2) moved = true;
      item.start = snapTime(origStart + dx / state.pixelsPerSec);
      node.style.left = `${item.start * state.pixelsPerSec}px`;
      if (type === 'text' || type === 'overlay') renderOverlaysPreview();
    };
    const onUp = () => {
      node.classList.remove('dragging');
      window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp);
      state.selected = { type, uid: item.uid };
      if (moved) { pushHistory(); syncMediaPreview(); }
      renderAll();
    };
    window.addEventListener('mousemove', onMove); window.addEventListener('mouseup', onUp);
  };
}

function assignTextLanes(texts) {
  const sorted = [...texts].sort((a, b) => a.start - b.start);
  const laneEnds = [], laneMap = new Map();
  sorted.forEach(t => {
    let assigned = laneEnds.findIndex(end => t.start >= end - 0.01);
    if (assigned === -1) { assigned = laneEnds.length; laneEnds.push(t.start + t.duration); }
    else laneEnds[assigned] = t.start + t.duration;
    laneMap.set(t.uid, assigned);
  });
  return { laneMap, laneCount: Math.max(1, laneEnds.length) };
}

let draggedClipIndex = null;

function renderTimeline() {
  const total = Math.max(
    getTotalDuration(),
    ...state.texts.map(t => t.start + t.duration),
    ...state.effects.map(ef => ef.start + ef.duration),
    ...state.overlays.map(o => o.start + o.duration),
    ...state.bgms.map(b => b.start + (b.outPoint - b.inPoint)), 0
  );
  const width = Math.max(el.timelineScroll.clientWidth || 1200, (total + 6) * state.pixelsPerSec + 44);
  el.timelineTrackWrap.style.width = `${width}px`;
  el.totalDurationDisplay.textContent = `/ ${fmtTime(getTotalDuration())}`;
  el.viewerPlaceholder.classList.toggle('hidden', state.timeline.length > 0);

  el.ruler.innerHTML = '';
  const step = state.pixelsPerSec < 40 ? 2 : 1;
  for (let s = 0; s <= Math.ceil(width / state.pixelsPerSec); s += step) {
    const tick = document.createElement('div'); tick.className = 'ruler-tick';
    tick.style.left = `${s * state.pixelsPerSec}px`; tick.textContent = `${s}s`;
    el.ruler.appendChild(tick);
  }

  el.textTrack.innerHTML = '';
  const { laneMap, laneCount } = assignTextLanes(state.texts);
  const laneH = 30;
  el.textTrack.style.height = `${Math.max(38, laneCount * laneH + 8)}px`;
  state.texts.forEach(t => {
    const z = Number(t.zIndex ?? 10);
    const div = document.createElement('div');
    div.className = `text-block ${state.selected?.type === 'text' && state.selected?.uid === t.uid ? 'selected' : ''}`;
    div.style.left = `${t.start * state.pixelsPerSec}px`;
    div.style.top = `${5 + (laneMap.get(t.uid) || 0) * laneH}px`;
    div.style.width = `${Math.max(28, t.duration * state.pixelsPerSec)}px`;
    div.innerHTML = `<span class="layer-pill">L${z}</span><span>${t.text}</span>`;
    attachHorizontalMoveHandler(div, t, 'text');
    el.textTrack.appendChild(div);
  });

  el.effectTrack.innerHTML = '';
  state.effects.forEach(ef => {
    const z = Number(ef.zIndex ?? 5);
    const label = EFFECT_LABEL_MAP[ef.effectType] || 'エフェクト';
    const div = document.createElement('div');
    div.className = `effect-block ${state.selected?.type === 'effect' && state.selected?.uid === ef.uid ? 'selected' : ''}`;
    div.style.left = `${ef.start * state.pixelsPerSec}px`;
    div.style.width = `${Math.max(28, ef.duration * state.pixelsPerSec)}px`;
    div.innerHTML = `<span class="layer-pill">L${z}</span><span>■ ${label}</span>`;
    attachHorizontalMoveHandler(div, ef, 'effect');
    el.effectTrack.appendChild(div);
  });

  el.overlayTrack.innerHTML = '';
  state.overlays.forEach(ov => {
    const z = Number(ov.zIndex ?? 1);
    const div = document.createElement('div');
    div.className = `overlay-block ${state.selected?.type === 'overlay' && state.selected?.uid === ov.uid ? 'selected' : ''}`;
    div.style.left = `${ov.start * state.pixelsPerSec}px`;
    div.style.width = `${Math.max(28, ov.duration * state.pixelsPerSec)}px`;
    div.innerHTML = `<span class="layer-pill">L${z}</span><span>🖼 ${ov.originalName}</span>`;
    attachHorizontalMoveHandler(div, ov, 'overlay');
    el.overlayTrack.appendChild(div);
  });

  el.magneticTrack.innerHTML = '';
  state.timeline.forEach((clip, idx) => {
    const widthPx = Math.max(30, clipEffectiveDuration(clip) * state.pixelsPerSec);
    const block = document.createElement('div');
    block.className = `clip-block ${state.selected?.type === 'video' && state.selected?.uid === clip.uid ? 'selected' : ''} ${state.tool === 'blade' ? 'blade-mode' : ''} ${clip.audioDetached ? 'detached' : ''}`;
    block.style.width = `${widthPx}px`; block.draggable = state.tool === 'select';
    block.innerHTML = `
      <div class="trim-handle left"></div>
      <div class="thumb-strip">${(clip.thumbnails || []).map(src => `<img src="${src}" />`).join('')}</div>
      <div class="clip-label">${clip.audioDetached ? '🔇 ' : ''}${clip.originalName}</div>
      <canvas class="waveform-canvas" width="${Math.floor(widthPx)}" height="34"></canvas>
      <div class="trim-handle right"></div>`;
    const buf = waveformCache.get(clip.url);
    if (buf) drawWaveformCanvas(block.querySelector('canvas'), buf, clip.inPoint, clip.outPoint, 'rgba(130, 210, 255, 0.72)');
    block.onclick = (e) => {
      if (state.tool === 'blade') {
        const rect = block.getBoundingClientRect();
        splitClip(clip.uid, clip.inPoint + (clip.outPoint - clip.inPoint) * ((e.clientX - rect.left) / rect.width));
      } else { state.selected = { type: 'video', uid: clip.uid }; renderAll(); }
    };
    block.ondragstart = (e) => { draggedClipIndex = idx; e.dataTransfer.effectAllowed = 'move'; };
    block.ondragover = (e) => { if (draggedClipIndex !== null && draggedClipIndex !== idx) e.preventDefault(); };
    block.ondrop = (e) => {
      if (draggedClipIndex !== null && draggedClipIndex !== idx) {
        e.preventDefault(); e.stopPropagation();
        const [moved] = state.timeline.splice(draggedClipIndex, 1);
        state.timeline.splice(idx, 0, moved);
        draggedClipIndex = null; pushHistory(); renderAll(); syncMediaPreview();
      }
    };
    attachTrimHandler(block.querySelector('.trim-handle.left'), clip, 'left');
    attachTrimHandler(block.querySelector('.trim-handle.right'), clip, 'right');
    el.magneticTrack.appendChild(block);
  });

  el.bgmTrack.innerHTML = '';
  state.bgms.forEach(b => {
    const widthPx = Math.max(30, (b.outPoint - b.inPoint) * state.pixelsPerSec);
    const div = document.createElement('div');
    div.className = `bgm-block ${b.isDetached ? 'detached-audio' : ''} ${state.selected?.type === 'bgm' && state.selected?.uid === b.uid ? 'selected' : ''}`;
    div.style.left = `${b.start * state.pixelsPerSec}px`; div.style.width = `${widthPx}px`;
    div.innerHTML = `<div class="clip-label">${b.isDetached ? '🔊 ' : '♪ '}${b.originalName}</div><canvas class="waveform-canvas" width="${Math.floor(widthPx)}" height="28"></canvas>`;
    const buf = waveformCache.get(b.url);
    if (buf) drawWaveformCanvas(div.querySelector('canvas'), buf, b.inPoint, b.outPoint, b.isDetached ? 'rgba(190, 227, 248, 0.85)' : 'rgba(154, 230, 180, 0.78)');
    attachHorizontalMoveHandler(div, b, 'bgm');
    el.bgmTrack.appendChild(div);
  });

  updatePlayheadUI();
}

function attachTrimHandler(handle, clip, side) {
  handle.onmousedown = (e) => {
    e.stopPropagation();
    const startX = e.clientX, origIn = clip.inPoint, origOut = clip.outPoint; let changed = false;
    const onMove = (ev) => {
      changed = true;
      const d = ((ev.clientX - startX) / state.pixelsPerSec) * clip.speed;
      if (side === 'left') clip.inPoint = Math.max(0, Math.min(origOut - 0.2, origIn + d));
      else clip.outPoint = Math.min(clip.sourceDuration, Math.max(origIn + 0.2, origOut + d));
      renderTimeline(); renderInspector(); syncMediaPreview();
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp);
      if (changed) pushHistory();
    };
    window.addEventListener('mousemove', onMove); window.addEventListener('mouseup', onUp);
  };
}

function splitClip(uid, splitPoint) {
  const idx = state.timeline.findIndex(c => c.uid === uid);
  if (idx === -1) return;
  const orig = state.timeline[idx];
  if (splitPoint <= orig.inPoint + 0.1 || splitPoint >= orig.outPoint - 0.1) return;
  const rightClip = { ...orig, uid: `clip_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, inPoint: splitPoint };
  orig.outPoint = splitPoint;
  state.timeline.splice(idx + 1, 0, rightClip);
  pushHistory(); renderAll();
}


// ============================================================
// v4.0: 視覚的オーディオトリマー（波形＋左右ハンドルドラッグ）
// ============================================================
function mountAudioVisualTrimmer(b, bMax, syncBgmTrim) {
  const wrap = document.getElementById('ibTrimVisual');
  const canvas = document.getElementById('ibTrimCanvas');
  const maskL = document.getElementById('ibTrimMaskL');
  const maskR = document.getElementById('ibTrimMaskR');
  const handleL = document.getElementById('ibTrimHandleL');
  const handleR = document.getElementById('ibTrimHandleR');
  const lenLabel = document.getElementById('ibTrimLen');
  const inInput = document.getElementById('ibIn');
  const outInput = document.getElementById('ibOut');
  if (!wrap || !canvas || !handleL || !handleR) return;

  // 波形を canvas に描画
  const drawWave = () => {
    const dpr = window.devicePixelRatio || 1;
    const rect = wrap.getBoundingClientRect();
    const w = Math.max(180, Math.round(rect.width || 240));
    const h = Math.max(40, Math.round(rect.height || 58));
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    // ベースライン
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.beginPath();
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.stroke();

    const buf = waveformCache.get(b.url);
    ctx.fillStyle = '#63b3ed';
    if (buf && buf.getChannelData) {
      const data = buf.getChannelData(0);
      const step = Math.max(1, Math.floor(data.length / w));
      for (let x = 0; x < w; x++) {
        let peak = 0;
        const start = x * step;
        for (let j = 0; j < step; j++) {
          const v = Math.abs(data[start + j] || 0);
          if (v > peak) peak = v;
        }
        const barH = Math.max(2, peak * (h - 8));
        ctx.fillRect(x, (h - barH) / 2, 1, barH);
      }
    } else {
      // 波形未読み込み時は擬似バーを表示しつつバックグラウンド読み込み
      for (let x = 0; x < w; x += 4) {
        const barH = 10 + Math.sin(x * 0.25) * 8 + Math.cos(x * 0.13) * 6;
        ctx.fillRect(x, (h - barH) / 2, 2, barH);
      }
      if (typeof loadWaveformBuffer === 'function' && b.url) {
        loadWaveformBuffer(b.url).then(() => drawWave());
      }
    }
  };

  const updateUI = () => {
    const inPct = Math.max(0, Math.min(100, (b.inPoint / bMax) * 100));
    const outPct = Math.max(0, Math.min(100, (b.outPoint / bMax) * 100));
    maskL.style.width = `${inPct}%`;
    maskR.style.width = `${Math.max(0, 100 - outPct)}%`;
    handleL.style.left = `${inPct}%`;
    handleR.style.left = `${outPct}%`;
    if (inInput) inInput.value = Number(b.inPoint || 0).toFixed(2);
    if (outInput) outInput.value = Number(b.outPoint ?? bMax).toFixed(2);
    if (lenLabel) lenLabel.textContent = `${Math.max(0.1, (b.outPoint ?? bMax) - (b.inPoint || 0)).toFixed(2)}秒`;
  };

  const attachDrag = (handle, isLeft) => {
    handle.onmousedown = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const rect = wrap.getBoundingClientRect();
      const onMove = (ev) => {
        const ratio = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)));
        const sec = ratio * bMax;
        if (isLeft) {
          b.inPoint = Math.max(0, Math.min((b.outPoint ?? bMax) - 0.1, sec));
        } else {
          b.outPoint = Math.min(bMax, Math.max((b.inPoint || 0) + 0.1, sec));
        }
        syncBgmTrim();
        updateUI();
        renderTimeline();
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        pushHistory();
        syncMediaPreview();
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    };
  };

  attachDrag(handleL, true);
  attachDrag(handleR, false);
  requestAnimationFrame(() => {
    drawWave();
    updateUI();
  });
}

function renderInspector() {
  if (!state.selected) { el.inspEmpty.classList.remove('hidden'); el.inspForm.classList.add('hidden'); return; }
  const { type, uid } = state.selected;
  el.inspEmpty.classList.add('hidden'); el.inspForm.classList.remove('hidden');

  if (type === 'video') {
    const c = state.timeline.find(x => x.uid === uid);
    if (!c) { state.selected = null; return renderInspector(); }
    el.inspForm.innerHTML = `
      <div class="field"><label>動画クリップ</label><div class="field-value">${c.originalName}</div></div>
      <div class="field-row">
        <div class="field"><label>開始 (秒)</label><input id="ivIn" type="number" step="0.1" value="${c.inPoint.toFixed(2)}" /></div>
        <div class="field"><label>終了 (秒)</label><input id="ivOut" type="number" step="0.1" value="${c.outPoint.toFixed(2)}" /></div>
      </div>
      <div class="field"><label>音量: ${Math.round(c.volume * 100)}%</label><input id="ivVol" type="range" min="0" max="2" step="0.05" value="${c.volume}" ${c.audioDetached ? 'disabled' : ''} /></div>
      <button id="ivDetach" class="btn btn-secondary full-width" ${(!c.hasAudio || c.audioDetached) ? 'disabled' : ''}>${c.audioDetached ? '✓ 音声は分離済み' : '🔊 音声を分離 (L・Jカット)'}</button>
      <details class="advanced-group">
        <summary>詳細設定（速度・回転・色調）</summary>
        <div class="advanced-body">
          <div class="field-row">
            <div class="field"><label>速度</label><select id="ivSpeed"><option value="0.5" ${c.speed === 0.5 ? 'selected' : ''}>0.5x</option><option value="1" ${c.speed === 1 ? 'selected' : ''}>1.0x</option><option value="1.5" ${c.speed === 1.5 ? 'selected' : ''}>1.5x</option><option value="2" ${c.speed === 2 ? 'selected' : ''}>2.0x</option></select></div>
            <div class="field"><label>回転</label><select id="ivRot"><option value="0" ${(c.rotate || 0) === 0 ? 'selected' : ''}>0°</option><option value="90" ${c.rotate === 90 ? 'selected' : ''}>90°</option><option value="180" ${c.rotate === 180 ? 'selected' : ''}>180°</option><option value="270" ${c.rotate === 270 ? 'selected' : ''}>270°</option></select></div>
          </div>
          <div class="field"><label>明るさ: ${Number(c.brightness || 0).toFixed(2)}</label><input id="ivBr" type="range" min="-0.5" max="0.5" step="0.02" value="${c.brightness || 0}" /></div>
          <div class="field"><label>コントラスト: ${Number(c.contrast ?? 1).toFixed(2)}</label><input id="ivCo" type="range" min="0.5" max="2" step="0.05" value="${c.contrast ?? 1}" /></div>
          <div class="field"><label>彩度: ${Number(c.saturation ?? 1).toFixed(2)}</label><input id="ivSa" type="range" min="0" max="2.5" step="0.05" value="${c.saturation ?? 1}" /></div>
        </div>
      </details>
      <button id="ivDel" class="btn btn-danger full-width">クリップを削除</button>
    `;
    document.getElementById('ivIn').onchange = (e) => { c.inPoint = Math.max(0, Math.min(c.outPoint - 0.1, Number(e.target.value))); pushHistory(); renderTimeline(); syncMediaPreview(); };
    document.getElementById('ivOut').onchange = (e) => { c.outPoint = Math.min(c.sourceDuration, Math.max(c.inPoint + 0.1, Number(e.target.value))); pushHistory(); renderTimeline(); syncMediaPreview(); };
    document.getElementById('ivVol').oninput = (e) => { c.volume = Number(e.target.value); syncMediaPreview(); };
    document.getElementById('ivVol').onchange = () => { pushHistory(); renderInspector(); };
    document.getElementById('ivDetach').onclick = detachAudioFromSelected;
    document.getElementById('ivSpeed').onchange = (e) => { c.speed = Number(e.target.value); pushHistory(); renderTimeline(); syncMediaPreview(); };
    document.getElementById('ivRot').onchange = (e) => { c.rotate = Number(e.target.value); pushHistory(); syncMediaPreview(); };
    document.getElementById('ivBr').oninput = (e) => { c.brightness = Number(e.target.value); syncMediaPreview(); };
    document.getElementById('ivCo').oninput = (e) => { c.contrast = Number(e.target.value); syncMediaPreview(); };
    document.getElementById('ivSa').oninput = (e) => { c.saturation = Number(e.target.value); syncMediaPreview(); };
    document.getElementById('ivDel').onclick = deleteSelected;
  } else if (type === 'text') {
    const t = state.texts.find(x => x.uid === uid);
    if (!t) { state.selected = null; return renderInspector(); }
    const z = Number(t.zIndex ?? 10);
    el.inspForm.innerHTML = `
      <div class="field"><label>テロップ文字</label><input id="itText" type="text" value="${t.text.replace(/"/g, '&quot;')}" /></div>
      <div class="field-row">
        <div class="field"><label>開始 (秒)</label><input id="itStart" type="number" step="0.1" min="0" value="${t.start.toFixed(2)}" /></div>
        <div class="field"><label>長さ (秒)</label><input id="itDur" type="number" step="0.1" min="0.2" value="${t.duration.toFixed(2)}" /></div>
      </div>
      <div class="field">
        <label>レイヤー（重なり順 / 大きいほど手前）</label>
        <input id="itZ" type="number" step="1" value="${z}" />
        <div class="layer-btns">
          <button id="itZDown" type="button" class="btn btn-secondary">↓ 背面へ</button>
          <button id="itZUp" type="button" class="btn btn-secondary">↑ 前面へ</button>
        </div>
      </div>
      <div class="field-row">
        <div class="field"><label>フォント</label><select id="itFont"><option value="gothic_bold" ${t.fontFamily === 'gothic_bold' ? 'selected' : ''}>ゴシック太字</option><option value="gothic" ${t.fontFamily === 'gothic' ? 'selected' : ''}>ゴシック標準</option><option value="mincho" ${t.fontFamily === 'mincho' ? 'selected' : ''}>明朝体</option><option value="maru" ${t.fontFamily === 'maru' ? 'selected' : ''}>丸ゴシック</option></select></div>
        <div class="field"><label>文字色</label><input id="itColor" type="color" value="${t.color}" /></div>
      </div>
      <div class="field"><label>文字サイズ: ${t.fontSize}px</label><input id="itSize" type="range" min="16" max="110" value="${t.fontSize}" /></div>
      <div class="field-row">
        <div class="field"><label>横 X: ${Math.round(t.x)}%</label><input id="itX" type="range" min="0" max="100" value="${Math.round(t.x)}" /></div>
        <div class="field"><label>縦 Y: ${Math.round(t.y)}%</label><input id="itY" type="range" min="0" max="100" value="${Math.round(t.y)}" /></div>
      </div>
      ${buildKeyframeUIHtml(t)}
      <button id="itDel" class="btn btn-danger full-width">テロップを削除</button>
    `;
    document.getElementById('itText').oninput = (e) => { t.text = e.target.value; renderTimeline(); renderOverlaysPreview(); };
    document.getElementById('itStart').onchange = (e) => { t.start = Math.max(0, Number(e.target.value)); pushHistory(); renderTimeline(); renderOverlaysPreview(); };
    document.getElementById('itDur').onchange = (e) => { t.duration = Math.max(0.2, Number(e.target.value)); pushHistory(); renderTimeline(); renderOverlaysPreview(); };
    document.getElementById('itZ').onchange = (e) => { t.zIndex = Number(e.target.value) || 0; pushHistory(); renderAll(); renderOverlaysPreview(); };
    document.getElementById('itZUp').onclick = () => { t.zIndex = Number(t.zIndex ?? 10) + 1; pushHistory(); renderAll(); renderOverlaysPreview(); };
    document.getElementById('itZDown').onclick = () => { t.zIndex = Number(t.zIndex ?? 10) - 1; pushHistory(); renderAll(); renderOverlaysPreview(); };
    document.getElementById('itFont').onchange = (e) => { t.fontFamily = e.target.value; pushHistory(); renderOverlaysPreview(); };
    document.getElementById('itColor').oninput = (e) => { t.color = e.target.value; renderOverlaysPreview(); };
    document.getElementById('itSize').oninput = (e) => { t.fontSize = Number(e.target.value); renderOverlaysPreview(); };
    document.getElementById('itX').oninput = (e) => { t.x = Number(e.target.value); renderOverlaysPreview(); };
    document.getElementById('itY').oninput = (e) => { t.y = Number(e.target.value); renderOverlaysPreview(); };
    bindKeyframeEvents(t);
    document.getElementById('itDel').onclick = deleteSelected;
  } else if (type === 'bgm') {
    const b = state.bgms.find(x => x.uid === uid);
    if (!b) { state.selected = null; return renderInspector(); }
    const bMax = Math.max(0.2, Number(b.sourceDuration || b.duration || 60));
    const bIn = Math.max(0, Number(b.inPoint || 0));
    const bOut = Math.min(bMax, Number(b.outPoint !== undefined ? b.outPoint : (bIn + (b.duration || bMax))));
    const bLen = Math.max(0.1, bOut - bIn);
    el.inspForm.innerHTML = `
      <div class="field"><label>${b.isDetached ? '分離した音声 (L/Jカット)' : 'BGM / 音声'}</label><div class="field-value">${b.originalName}</div></div>
      <div class="field"><label>開始位置 (秒) — 左右ドラッグでも移動可能</label><input id="ibStart" type="number" step="0.1" min="0" value="${b.start.toFixed(2)}" /></div>
      <div class="field" style="border:1px solid rgba(99,179,237,0.35);background:rgba(99,179,237,0.06);border-radius:6px;padding:8px;">
        <label style="color:#90cdf4;font-weight:700;margin-bottom:2px;display:block;">✂️ 音声カット（トリミング）</label>
        <div id="ibTrimVisual" class="audio-trim-visual">
          <canvas id="ibTrimCanvas" class="audio-trim-canvas"></canvas>
          <div id="ibTrimMaskL" class="audio-trim-mask left"></div>
          <div id="ibTrimMaskR" class="audio-trim-mask right"></div>
          <div id="ibTrimHandleL" class="audio-trim-handle left" title="ドラッグしてカット開始位置を調整"></div>
          <div id="ibTrimHandleR" class="audio-trim-handle right" title="ドラッグしてカット終了位置を調整"></div>
        </div>
        <div class="audio-trim-hint">← 左右の青いバーをドラッグして視覚的にカット →</div>
        <div class="field-row">
          <div class="field"><label>カット開始 IN (秒)</label><input id="ibIn" type="number" step="0.1" min="0" max="${bMax.toFixed(2)}" value="${bIn.toFixed(2)}" /></div>
          <div class="field"><label>カット終了 OUT (秒)</label><input id="ibOut" type="number" step="0.1" min="0.1" max="${bMax.toFixed(2)}" value="${bOut.toFixed(2)}" /></div>
        </div>
        <div style="font-size:11px;color:var(--text-muted);margin-top:4px;">使用する長さ: <strong id="ibTrimLen">${bLen.toFixed(2)}秒</strong>（元: ${bMax.toFixed(2)}秒）</div>
      </div>
      <div class="field"><label>音量: ${Math.round(b.volume * 100)}%</label><input id="ibVol" type="range" min="0" max="2" step="0.05" value="${b.volume}" /></div>
      <div class="field-row">
        <div class="field"><label>フェードイン (秒)</label><input id="ibFI" type="number" step="0.1" min="0" max="5" value="${b.fadeIn ?? 0}" /></div>
        <div class="field"><label>フェードアウト (秒)</label><input id="ibFO" type="number" step="0.1" min="0" max="5" value="${b.fadeOut ?? 0}" /></div>
      </div>
      <button id="ibDel" class="btn btn-danger full-width">音声を削除</button>
    `;
    const syncBgmTrim = () => {
      b.inPoint = Math.max(0, Math.min(bMax - 0.1, Number(b.inPoint || 0)));
      b.outPoint = Math.max(b.inPoint + 0.1, Math.min(bMax, Number(b.outPoint ?? bMax)));
      b.duration = Math.max(0.1, b.outPoint - b.inPoint);
    };
    document.getElementById('ibStart').onchange = (e) => { b.start = Math.max(0, Number(e.target.value)); pushHistory(); renderTimeline(); syncMediaPreview(); };
    document.getElementById('ibIn').onchange = (e) => { b.inPoint = Number(e.target.value); syncBgmTrim(); pushHistory(); renderTimeline(); renderInspector(); syncMediaPreview(); };
    document.getElementById('ibOut').onchange = (e) => { b.outPoint = Number(e.target.value); syncBgmTrim(); pushHistory(); renderTimeline(); renderInspector(); syncMediaPreview(); };
    document.getElementById('ibVol').oninput = (e) => { b.volume = Number(e.target.value); syncMediaPreview(); };
    document.getElementById('ibFI').onchange = (e) => { b.fadeIn = Math.max(0, Number(e.target.value)); pushHistory(); };
    document.getElementById('ibFO').onchange = (e) => { b.fadeOut = Math.max(0, Number(e.target.value)); pushHistory(); };
    mountAudioVisualTrimmer(b, bMax, syncBgmTrim);
    document.getElementById('ibDel').onclick = deleteSelected;
  } else if (type === 'effect') {
    const ef = state.effects.find(x => x.uid === uid);
    if (!ef) { state.selected = null; return renderInspector(); }
    const z = Number(ef.zIndex ?? 5);
    const et = ef.effectType || 'mosaic';
    el.inspForm.innerHTML = `
      <div class="field"><label>エフェクト種類</label>
        <select id="ieType">
          <option value="mosaic" ${et === 'mosaic' ? 'selected' : ''}>モザイク</option>
          <option value="blur" ${et === 'blur' ? 'selected' : ''}>ぼかし（ブラー）</option>
          <option value="solid" ${et === 'solid' ? 'selected' : ''}>黒塗り / 色ボックス</option>
          <option value="darken" ${et === 'darken' ? 'selected' : ''}>暗くする（ディマー）</option>
          <option value="invert" ${et === 'invert' ? 'selected' : ''}>色反転（ネガ）</option>
        </select>
      </div>
      <div class="field-row">
        <div class="field"><label>開始 (秒)</label><input id="ieStart" type="number" step="0.1" min="0" value="${ef.start.toFixed(2)}" /></div>
        <div class="field"><label>長さ (秒)</label><input id="ieDur" type="number" step="0.1" min="0.2" value="${ef.duration.toFixed(2)}" /></div>
      </div>
      <div class="field">
        <label>レイヤー（重なり順 / 大きいほど手前）</label>
        <input id="ieZ" type="number" step="1" value="${z}" />
        <div class="layer-btns">
          <button id="ieZDown" type="button" class="btn btn-secondary">↓ 背面へ</button>
          <button id="ieZUp" type="button" class="btn btn-secondary">↑ 前面へ</button>
        </div>
      </div>
      <div class="field-row">
        <div class="field"><label>横 X: ${Math.round(ef.x)}%</label><input id="ieX" type="range" min="0" max="100" value="${Math.round(ef.x)}" /></div>
        <div class="field"><label>縦 Y: ${Math.round(ef.y)}%</label><input id="ieY" type="range" min="0" max="100" value="${Math.round(ef.y)}" /></div>
      </div>
      <div class="field-row">
        <div class="field"><label>幅 W: ${Math.round(ef.w)}%</label><input id="ieW" type="range" min="4" max="100" value="${Math.round(ef.w)}" /></div>
        <div class="field"><label>高さ H: ${Math.round(ef.h)}%</label><input id="ieH" type="range" min="4" max="100" value="${Math.round(ef.h)}" /></div>
      </div>
      ${(et === 'mosaic' || et === 'blur') ? `<div class="field"><label>強さ: ${ef.strength ?? 14}</label><input id="ieStr" type="range" min="4" max="36" value="${ef.strength ?? 14}" /></div>` : ''}
      ${(et === 'solid') ? `<div class="field-row"><div class="field"><label>ボックス色</label><input id="ieCol" type="color" value="${ef.color || '#000000'}" /></div><div class="field"><label>不透明度: ${Math.round((ef.opacity ?? 1) * 100)}%</label><input id="ieOp" type="range" min="0.1" max="1" step="0.05" value="${ef.opacity ?? 1}" /></div></div>` : ''}
      ${(et === 'darken') ? `<div class="field"><label>暗さ: ${Math.round((ef.opacity ?? 0.65) * 100)}%</label><input id="ieOp" type="range" min="0.1" max="0.95" step="0.05" value="${ef.opacity ?? 0.65}" /></div>` : ''}
      ${buildKeyframeUIHtml(ef)}
      <button id="ieDel" class="btn btn-danger full-width">エフェクトを削除</button>
    `;
    document.getElementById('ieType').onchange = (e) => { ef.effectType = e.target.value; pushHistory(); renderAll(); renderOverlaysPreview(); };
    document.getElementById('ieStart').onchange = (e) => { ef.start = Math.max(0, Number(e.target.value)); pushHistory(); renderTimeline(); renderOverlaysPreview(); };
    document.getElementById('ieDur').onchange = (e) => { ef.duration = Math.max(0.2, Number(e.target.value)); pushHistory(); renderTimeline(); renderOverlaysPreview(); };
    document.getElementById('ieZ').onchange = (e) => { ef.zIndex = Number(e.target.value) || 0; pushHistory(); renderAll(); renderOverlaysPreview(); };
    document.getElementById('ieZUp').onclick = () => { ef.zIndex = Number(ef.zIndex ?? 5) + 1; pushHistory(); renderAll(); renderOverlaysPreview(); };
    document.getElementById('ieZDown').onclick = () => { ef.zIndex = Number(ef.zIndex ?? 5) - 1; pushHistory(); renderAll(); renderOverlaysPreview(); };
    document.getElementById('ieX').oninput = (e) => { ef.x = Number(e.target.value); renderOverlaysPreview(); };
    document.getElementById('ieY').oninput = (e) => { ef.y = Number(e.target.value); renderOverlaysPreview(); };
    document.getElementById('ieW').oninput = (e) => { ef.w = Number(e.target.value); renderOverlaysPreview(); };
    document.getElementById('ieH').oninput = (e) => { ef.h = Number(e.target.value); renderOverlaysPreview(); };
    const strEl = document.getElementById('ieStr'); if (strEl) strEl.oninput = (e) => { ef.strength = Number(e.target.value); renderOverlaysPreview(); };
    const colEl = document.getElementById('ieCol'); if (colEl) colEl.oninput = (e) => { ef.color = e.target.value; renderOverlaysPreview(); };
    const opEl = document.getElementById('ieOp'); if (opEl) opEl.oninput = (e) => { ef.opacity = Number(e.target.value); renderOverlaysPreview(); };
    bindKeyframeEvents(ef);
    document.getElementById('ieDel').onclick = deleteSelected;
  } else if (type === 'overlay') {
    const o = state.overlays.find(x => x.uid === uid);
    if (!o) { state.selected = null; return renderInspector(); }
    const z = Number(o.zIndex ?? 1);
    el.inspForm.innerHTML = `
      <div class="field"><label>画像 / ロゴ</label><div class="field-value">${o.originalName}</div></div>
      <div class="field-row">
        <div class="field"><label>開始 (秒)</label><input id="ioStart" type="number" step="0.1" min="0" value="${o.start.toFixed(2)}" /></div>
        <div class="field"><label>長さ (秒)</label><input id="ioDur" type="number" step="0.1" min="0.2" value="${o.duration.toFixed(2)}" /></div>
      </div>
      <div class="field">
        <label>レイヤー（重なり順 / 大きいほど手前）</label>
        <input id="ioZ" type="number" step="1" value="${z}" />
        <div class="layer-btns">
          <button id="ioZDown" type="button" class="btn btn-secondary">↓ 背面へ</button>
          <button id="ioZUp" type="button" class="btn btn-secondary">↑ 前面へ</button>
        </div>
      </div>
      <div class="field"><label>サイズ: ${o.scale}%</label><input id="ioScale" type="range" min="5" max="80" value="${o.scale}" /></div>
      <div class="field"><label>不透明度: ${Math.round(o.opacity * 100)}%</label><input id="ioOp" type="range" min="0.1" max="1" step="0.05" value="${o.opacity}" /></div>
      ${buildKeyframeUIHtml(o)}
      <button id="ioDel" class="btn btn-danger full-width">画像を削除</button>
    `;
    document.getElementById('ioStart').onchange = (e) => { o.start = Math.max(0, Number(e.target.value)); pushHistory(); renderTimeline(); renderOverlaysPreview(); };
    document.getElementById('ioDur').onchange = (e) => { o.duration = Math.max(0.2, Number(e.target.value)); pushHistory(); renderTimeline(); renderOverlaysPreview(); };
    document.getElementById('ioZ').onchange = (e) => { o.zIndex = Number(e.target.value) || 0; pushHistory(); renderAll(); renderOverlaysPreview(); };
    document.getElementById('ioZUp').onclick = () => { o.zIndex = Number(o.zIndex ?? 1) + 1; pushHistory(); renderAll(); renderOverlaysPreview(); };
    document.getElementById('ioZDown').onclick = () => { o.zIndex = Number(o.zIndex ?? 1) - 1; pushHistory(); renderAll(); renderOverlaysPreview(); };
    document.getElementById('ioScale').oninput = (e) => { o.scale = Number(e.target.value); renderOverlaysPreview(); };
    document.getElementById('ioOp').oninput = (e) => { o.opacity = Number(e.target.value); renderOverlaysPreview(); };
    bindKeyframeEvents(o);
    document.getElementById('ioDel').onclick = deleteSelected;
  }
}

function deleteSelected() {
  if (!state.selected) return;
  const { type, uid } = state.selected;
  if (type === 'video') state.timeline = state.timeline.filter(c => c.uid !== uid);
  if (type === 'text') state.texts = state.texts.filter(t => t.uid !== uid);
  if (type === 'effect') state.effects = state.effects.filter(ef => ef.uid !== uid);
  if (type === 'overlay') state.overlays = state.overlays.filter(o => o.uid !== uid);
  if (type === 'bgm') state.bgms = state.bgms.filter(b => b.uid !== uid);
  state.selected = null; pushHistory(); renderAll(); renderOverlaysPreview(); syncMediaPreview();
}
function renderAll() { renderTimeline(); renderInspector(); }

function attachStageDrag(node, item, type) {
  node.onmousedown = (e) => {
    e.stopPropagation(); e.preventDefault();
    state.selected = { type, uid: item.uid };
    const rect = el.videoStage.getBoundingClientRect(); let moved = false;
    const onMove = (ev) => {
      moved = true;
      item.x = Math.round(Math.max(0, Math.min(100, ((ev.clientX - rect.left) / rect.width) * 100)));
      item.y = Math.round(Math.max(0, Math.min(100, ((ev.clientY - rect.top) / rect.height) * 100)));
      node.style.left = `${item.x}%`; node.style.top = `${item.y}%`;
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp);
      if (moved) pushHistory(); renderAll(); renderOverlaysPreview();
    };
    window.addEventListener('mousemove', onMove); window.addEventListener('mouseup', onUp);
  };
}

// 画像・テロップを zIndex の昇順（小さいほど奥、大きいほど手前）で共通レイヤーに描画
function renderOverlaysPreview() {
  const tNow = state.playheadTime;
  el.compositeOverlayLayer.innerHTML = '';
  const boxPad = Math.round(10 * PREVIEW_SCALE);

  const layers = [
    ...state.effects.map((item, idx) => ({ kind: 'effect', item, zIndex: Number(item.zIndex ?? 5), order: idx })),
    ...state.overlays.map((item, idx) => ({ kind: 'overlay', item, zIndex: Number(item.zIndex ?? 1), order: state.effects.length + idx })),
    ...state.texts.map((item, idx) => ({ kind: 'text', item, zIndex: Number(item.zIndex ?? 10), order: state.effects.length + state.overlays.length + idx }))
  ].sort((a, b) => (a.zIndex - b.zIndex) || (a.order - b.order));

  layers.forEach((layer, renderIdx) => {
    if (layer.kind === 'effect') {
      const ef = layer.item;
      if (tNow >= ef.start && tNow <= ef.start + ef.duration) {
        const div = document.createElement('div');
        const isSel = state.selected?.type === 'effect' && state.selected?.uid === ef.uid;
        const et = ef.effectType || 'mosaic';
        div.className = `preview-effect-item effect-${et} ${isSel ? 'selected' : ''}`;
        const kfEf = interpolateKeyframes(ef, tNow - ef.start);
        div.style.left = `${kfEf.x}%`;
        div.style.top = `${kfEf.y}%`;
        div.style.width = `${kfEf.w ?? ef.w}%`;
        div.style.height = `${kfEf.h ?? ef.h}%`;
        div.style.zIndex = String(renderIdx + 1);
        if (et === 'mosaic') {
          const px = Math.max(4, Math.round(Number(ef.strength ?? 14)));
          div.style.backgroundSize = `${px}px ${px}px`;
        } else if (et === 'blur') {
          const rad = Math.max(2, Math.round(Number(ef.strength ?? 14) * 0.6));
          div.style.backdropFilter = `blur(${rad}px)`;
          div.style.webkitBackdropFilter = `blur(${rad}px)`;
        } else if (et === 'solid') {
          div.style.background = ef.color || '#000000';
          div.style.opacity = String(ef.opacity ?? 1);
        } else if (et === 'darken') {
          div.style.background = `rgba(0,0,0,${ef.opacity ?? 0.65})`;
        }
        // 右下リサイズハンドル
        const rh = document.createElement('div');
        rh.className = 'effect-resize-handle';
        rh.onmousedown = (e) => {
          e.stopPropagation(); e.preventDefault();
          state.selected = { type: 'effect', uid: ef.uid };
          const rect = el.videoStage.getBoundingClientRect();
          const startX = e.clientX, startY = e.clientY;
          const origW = ef.w, origH = ef.h;
          const onMove = (ev) => {
            ef.w = Math.max(4, Math.min(100, Math.round(origW + ((ev.clientX - startX) / rect.width) * 100 * 2)));
            ef.h = Math.max(4, Math.min(100, Math.round(origH + ((ev.clientY - startY) / rect.height) * 100 * 2)));
            div.style.width = `${ef.w}%`; div.style.height = `${ef.h}%`;
          };
          const onUp = () => {
            window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp);
            pushHistory(); renderAll(); renderOverlaysPreview();
          };
          window.addEventListener('mousemove', onMove); window.addEventListener('mouseup', onUp);
        };
        div.appendChild(rh);
        attachStageDrag(div, ef, 'effect');
        el.compositeOverlayLayer.appendChild(div);
      }
    } else if (layer.kind === 'overlay') {
      const o = layer.item;
      if (tNow >= o.start && tNow <= o.start + o.duration) {
        const img = document.createElement('img'); img.src = o.url;
        img.className = `preview-image-item ${state.selected?.type === 'overlay' && state.selected?.uid === o.uid ? 'selected' : ''}`;
        const kfO = interpolateKeyframes(o, tNow - o.start);
        img.style.left = `${kfO.x}%`; img.style.top = `${kfO.y}%`;
        img.style.width = `${o.scale}%`; img.style.opacity = String(o.opacity ?? 1);
        img.style.zIndex = String(renderIdx + 1);
        attachStageDrag(img, o, 'overlay');
        el.compositeOverlayLayer.appendChild(img);
      }
    } else {
      const t = layer.item;
      if (tNow >= t.start && tNow <= t.start + t.duration) {
        const div = document.createElement('div');
        const fs = FONT_CSS_MAP[t.fontFamily || 'gothic_bold'] || FONT_CSS_MAP.gothic_bold;
        div.className = `preview-text-item ${state.selected?.type === 'text' && state.selected?.uid === t.uid ? 'selected' : ''}`;
        const kfT = interpolateKeyframes(t, tNow - t.start);
        div.style.left = `${kfT.x}%`; div.style.top = `${kfT.y}%`;
        div.style.fontFamily = fs.family; div.style.fontWeight = fs.weight;
        div.style.color = t.color; div.style.fontSize = `${Math.max(8, t.fontSize * PREVIEW_SCALE)}px`;
        div.style.padding = `${boxPad}px`;
        div.style.background = `rgba(0, 0, 0, ${t.boxOpacity ?? 0.55})`;
        div.style.zIndex = String(renderIdx + 1);
        div.textContent = t.text;
        attachStageDrag(div, t, 'text');
        el.compositeOverlayLayer.appendChild(div);
      }
    }
  });
}

function updatePlayheadUI() {
  el.playhead.style.left = `${44 + state.playheadTime * state.pixelsPerSec}px`;
  el.timecodeDisplay.textContent = fmtTime(state.playheadTime);
}

function syncMediaPreview() {
  renderOverlaysPreview();
  const hit = locateAtTime(state.playheadTime);
  if (!hit) { el.previewVideo.pause(); }
  else {
    const { clip, offset } = hit;
    const previewSrc = (el.proxyToggle.checked && clip.proxyUrl) ? clip.proxyUrl : clip.url;
    if (!el.previewVideo.src.endsWith(previewSrc)) el.previewVideo.src = previewSrc;
    el.previewVideo.volume = clip.audioDetached ? 0 : Math.min(1, clip.volume);
    el.previewVideo.playbackRate = clip.speed;
    el.previewVideo.style.filter = `brightness(${1 + Number(clip.brightness || 0)}) contrast(${Number(clip.contrast ?? 1)}) saturate(${Number(clip.saturation ?? 1)})`;
    el.previewVideo.style.transform = `rotate(${clip.rotate || 0}deg)`;
    const targetTime = clip.inPoint + offset;
    if (Math.abs(el.previewVideo.currentTime - targetTime) > 0.15) el.previewVideo.currentTime = targetTime;
    if (state.isPlaying && el.previewVideo.paused) el.previewVideo.play().catch(() => {});
    if (!state.isPlaying && !el.previewVideo.paused) el.previewVideo.pause();
  }
  state.bgms.forEach(b => {
    let audio = bgmAudioEls.get(b.uid); if (!audio) { audio = new Audio(b.url); bgmAudioEls.set(b.uid, audio); }
    const localT = state.playheadTime - b.start;
    if (localT >= 0 && localT <= b.outPoint - b.inPoint) {
      audio.volume = Math.min(1, b.volume);
      if (Math.abs(audio.currentTime - (b.inPoint + localT)) > 0.2) audio.currentTime = b.inPoint + localT;
      if (state.isPlaying && audio.paused) audio.play().catch(() => {});
      if (!state.isPlaying && !audio.paused) audio.pause();
    } else if (!audio.paused) audio.pause();
  });
}

function togglePlay() {
  if (!state.timeline.length && !state.bgms.length) return;
  state.isPlaying = !state.isPlaying;
  el.playPauseBtn.textContent = state.isPlaying ? '⏸ 停止' : '▶ 再生';
  if (state.isPlaying) { if (state.playheadTime >= getTotalDuration()) state.playheadTime = 0; state.lastFrameTime = performance.now(); loop(); }
  else { cancelAnimationFrame(state.rafId); el.previewVideo.pause(); bgmAudioEls.forEach(a => a.pause()); }
}

function loop() {
  if (!state.isPlaying) return;
  const now = performance.now();
  state.playheadTime += (now - state.lastFrameTime) / 1000;
  state.lastFrameTime = now;
  const total = getTotalDuration();
  if (total > 0 && state.playheadTime >= total) { state.playheadTime = total; togglePlay(); }
  updatePlayheadUI(); syncMediaPreview();
  state.rafId = requestAnimationFrame(loop);
}

// ストレージ管理モーダル
async function refreshStorageStats() {
  const res = await fetch('/api/storage');
  const s = await res.json();
  el.storageStats.innerHTML = `
    <div class="storage-row"><span>アップロード素材 (uploads)</span><strong>${s.uploads.files}件 / ${fmtBytes(s.uploads.bytes)}</strong></div>
    <div class="storage-row"><span>書き出し済み動画 (outputs)</span><strong>${s.outputs.files}件 / ${fmtBytes(s.outputs.bytes)}</strong></div>
    <div class="storage-row"><span>軽量プロキシ動画 (proxies)</span><strong>${s.proxies.files}件 / ${fmtBytes(s.proxies.bytes)}</strong></div>
    <div class="storage-row"><span>サムネイル (thumbnails)</span><strong>${s.thumbnails.files}件 / ${fmtBytes(s.thumbnails.bytes)}</strong></div>
  `;
}

el.storageBtn.onclick = () => { el.storageModal.classList.remove('hidden'); refreshStorageStats(); };
el.closeStorageBtn.onclick = () => el.storageModal.classList.add('hidden');
document.querySelectorAll('[data-cleanup]').forEach(btn => {
  btn.onclick = async () => {
    const target = btn.dataset.cleanup;
    if (target === 'all' && !confirm('アップロード素材も含めすべて削除しますか？')) return;
    showLoading('不要ファイルを整理しています...', 'サーバーのストレージをクリーンアップ中です。'); try { await fetch('/api/storage/cleanup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ target }) }); } finally { hideLoading(); }
    await refreshStorageStats();
  };
});

// イベント
el.fileInput.onchange = (e) => uploadFiles(e.target.files);
el.dropZone.ondragover = (e) => { e.preventDefault(); el.dropZone.classList.add('dragover'); };
el.dropZone.ondragleave = () => el.dropZone.classList.remove('dragover');
el.dropZone.ondrop = (e) => { e.preventDefault(); el.dropZone.classList.remove('dragover'); if (e.dataTransfer.files.length) uploadFiles(e.dataTransfer.files); };
el.ruler.onclick = (e) => { const rect = el.ruler.getBoundingClientRect(); state.playheadTime = Math.max(0, (e.clientX - rect.left) / state.pixelsPerSec); updatePlayheadUI(); syncMediaPreview(); };
el.playPauseBtn.onclick = togglePlay;
el.prevBtn.onclick = () => { state.playheadTime = 0; updatePlayheadUI(); syncMediaPreview(); };
el.zoomSlider.oninput = (e) => { state.pixelsPerSec = Number(e.target.value); renderTimeline(); };
el.addTextBtn.onclick = addTextOverlay;
el.addEffectBtn.onclick = addEffectLayer;
el.detachAudioBtn.onclick = detachAudioFromSelected;

// ============================================================
// AI 自動文字起こし＆テロップ自動生成（ローカル Whisper）
// ============================================================
let transcribeTarget = null;

el.transcribeBtn.onclick = () => {
  if (!state.selected || (state.selected.type !== 'video' && state.selected.type !== 'bgm')) {
    return alert('タイムライン上で文字起こししたい「動画」または「音声」クリップを選択してから押してください。');
  }
  const list = state.selected.type === 'video' ? state.timeline : state.bgms;
  const clip = list.find(x => x.uid === state.selected.uid);
  if (!clip) return;
  if (state.selected.type === 'video' && !clip.hasAudio) {
    return alert('選択中の動画には音声が含まれていません。');
  }
  transcribeTarget = { type: state.selected.type, clip };
  el.asrStatus.classList.add('hidden');
  el.runTranscribeBtn.disabled = false;
  el.transcribeModal.classList.remove('hidden');
};

el.closeTranscribeBtn.onclick = () => {
  el.transcribeModal.classList.add('hidden');
};

el.runTranscribeBtn.onclick = async () => {
  if (!transcribeTarget) return;
  const { type, clip } = transcribeTarget;
  const language = el.asrLanguage.value;
  const model = el.asrModel.value;

  el.runTranscribeBtn.disabled = true;
  el.asrStatus.classList.remove('hidden');
  el.asrStatus.textContent = '音声を解析しています... 初回はモデル取得のため数分かかる場合があります。';

  try {
    showLoading('AI自動字幕を生成しています...', 'Whisperで音声を解析中です。初回はモデル取得のため数分かかる場合があります。');
    const res = await fetch('/api/transcribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: clip.filename, language, model })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '文字起こしに失敗しました');

    const chunks = data.chunks || [];
    if (!chunks.length) {
      el.asrStatus.textContent = '音声からテキストを検出できませんでした。';
      el.runTranscribeBtn.disabled = false;
      return;
    }

    // クリップのタイムライン開始位置とトリム範囲に合わせてテロップを自動配置
    const clipTimelineStart = type === 'video'
      ? getClipStartOnTimeline(clip.uid)
      : Number(clip.start || 0);
    const inPt = Number(clip.inPoint || 0);
    const outPt = Number(clip.outPoint ?? clip.sourceDuration ?? 99999);
    const speed = Number(clip.speed || 1);

    let addedCount = 0;
    let nextZ = getNextZIndex();

    chunks.forEach(ch => {
      if (ch.end <= inPt || ch.start >= outPt) return;
      const clampedStart = Math.max(ch.start, inPt);
      const clampedEnd = Math.min(ch.end, outPt);
      const dur = Math.max(0.4, (clampedEnd - clampedStart) / speed);
      const tlStart = clipTimelineStart + (clampedStart - inPt) / speed;

      state.texts.push({
        uid: `txt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        text: ch.text,
        fontFamily: 'gothic_bold',
        start: Math.max(0, Math.round(tlStart * 20) / 20),
        duration: Math.round(dur * 20) / 20,
        fontSize: 38,
        color: '#ffffff',
        x: 50,
        y: 86,
        boxOpacity: 0.6,
        outlineWidth: 2,
        outlineColor: '#000000',
        shadow: true,
        fadeDuration: 0.1,
        zIndex: nextZ++
      });
      addedCount++;
    });

    pushHistory();
    renderAll();
    renderOverlaysPreview();
    el.transcribeModal.classList.add('hidden');
    alert(`${addedCount} 件のテロップを自動生成してタイムラインに配置しました！`);
  } catch (err) {
    el.asrStatus.textContent = 'エラー: ' + err.message;
  } finally {
    el.runTranscribeBtn.disabled = false;
    hideLoading();
  }
};

el.undoBtn.onclick = undo; el.redoBtn.onclick = redo;
el.toolSelect.onclick = () => { state.tool = 'select'; el.toolSelect.classList.add('active'); el.toolBlade.classList.remove('active'); renderTimeline(); };
el.toolBlade.onclick = () => { state.tool = 'blade'; el.toolBlade.classList.add('active'); el.toolSelect.classList.remove('active'); renderTimeline(); };

window.addEventListener('keydown', (e) => {
  if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
  const cmd = e.metaKey || e.ctrlKey;
  if (cmd && e.key.toLowerCase() === 'z' && e.shiftKey) { e.preventDefault(); return redo(); }
  if (cmd && e.key.toLowerCase() === 'z') { e.preventDefault(); return undo(); }
  if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
  if (e.key.toLowerCase() === 'v') el.toolSelect.click();
  if (e.key.toLowerCase() === 'b') el.toolBlade.click();
  if ((e.key === 'Delete' || e.key === 'Backspace') && state.selected) deleteSelected();
});

el.exportBtn.onclick = async () => {
  if (!state.timeline.length) return alert('タイムラインに動画クリップを追加してください。');
  const resolution = el.resolutionSelect.value, format = el.formatSelect.value;
  el.exportModal.classList.remove('hidden');
  el.modalTitle.textContent = `書き出し中 (${format.toUpperCase()} / ${resolution.toUpperCase()})...`;
  el.modalDesc.textContent = '元の高画質ファイルを使って書き出しています。';
  el.progressBar.style.width = '0%'; el.progressText.textContent = '0%';
  el.modalActions.classList.add('hidden'); el.downloadLink.classList.remove('hidden');
  try {
    const res = await fetch('/api/export', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clips: state.timeline, texts: state.texts, overlays: state.overlays, effects: state.effects, bgms: state.bgms, resolution, aspect: state.aspectRatio || '16:9', format, encoder: el.exportEncoder ? el.exportEncoder.value : 'auto' })
    });
    const { jobId, error } = await res.json();
    if (!res.ok) throw new Error(error);
    window.__currentExportJobId = jobId;
    if (el.exportCancelWrap) el.exportCancelWrap.classList.remove('hidden');
    if (el.cancelExportBtn) {
      el.cancelExportBtn.disabled = false;
      el.cancelExportBtn.textContent = '書き出しを中止';
    }
    const es = new EventSource(`/api/export-progress/${jobId}`);
    window.__currentExportES = es;
    es.onmessage = (ev) => {
      const job = JSON.parse(ev.data);
      el.progressBar.style.width = `${job.percent}%`; el.progressText.textContent = `${job.percent}%`;
      if (job.status === 'cancelled') {
        es.close();
        window.__currentExportJobId = null;
        if (el.exportCancelWrap) el.exportCancelWrap.classList.add('hidden');
        el.modalTitle.textContent = '書き出しを中止しました';
        el.modalDesc.textContent = 'FFmpeg の処理を中断しました。';
        el.downloadLink.classList.add('hidden');
        el.modalActions.classList.remove('hidden');
        return;
      }
      if (job.status === 'done') {
        if (el.exportCancelWrap) el.exportCancelWrap.classList.add('hidden');
        window.__currentExportJobId = null;
        es.close(); el.modalTitle.textContent = '書き出し完了！'; el.modalDesc.textContent = job.filename;
        el.downloadLink.href = job.downloadUrl; el.modalActions.classList.remove('hidden');
      } else if (job.status === 'error') {
        es.close(); el.modalTitle.textContent = 'エラー'; el.modalDesc.textContent = job.error;
        el.downloadLink.classList.add('hidden'); el.modalActions.classList.remove('hidden');
      }
    };
  } catch (err) {
    el.modalTitle.textContent = 'エラー'; el.modalDesc.textContent = err.message;
    el.downloadLink.classList.add('hidden'); el.modalActions.classList.remove('hidden');
  }
};
el.closeModalBtn.onclick = () => el.exportModal.classList.add('hidden');

pushHistory();
renderAll();


// 起動時にサーバーの対応エンコーダーを確認（AlmaLinux 等で Mac 専用選択肢を無効化）
(async function probeServerEncoders() {
  try {
    const res = await fetch('/api/health');
    if (!res.ok) return;
    const info = await res.json();
    if (!el.exportEncoder) return;
    const vtOpt = el.exportEncoder.querySelector('option[value="h264_videotoolbox"]');
    const canVT = info.platform === 'darwin' && info.encoders && info.encoders.h264_videotoolbox;
    if (vtOpt && !canVT) {
      vtOpt.disabled = true;
      vtOpt.textContent = '高速 (Mac専用 / この環境では非対応)';
    }
    const autoOpt = el.exportEncoder.querySelector('option[value="auto"]');
    if (autoOpt) {
      autoOpt.textContent = canVT ? 'エンコーダー: 自動 (Mac高速)' : 'エンコーダー: 自動 (標準libx264)';
    }
  } catch (e) {
    console.warn('Health check failed:', e);
  }
})();


// ============================================================
// v3.7: アスペクト比切り替え (16:9 / 9:16 / 1:1)
// ============================================================
function applyAspectRatio(ratio) {
  state.aspectRatio = ratio || '16:9';
  if (!el.videoStage) return;
  el.videoStage.classList.remove('aspect-16-9', 'aspect-9-16', 'aspect-1-1');
  if (state.aspectRatio === '9:16') el.videoStage.classList.add('aspect-9-16');
  else if (state.aspectRatio === '1:1') el.videoStage.classList.add('aspect-1-1');
  else el.videoStage.classList.add('aspect-16-9');
  if (typeof renderOverlaysPreview === 'function') renderOverlaysPreview();
}

if (el.aspectRatioSelect) {
  el.aspectRatioSelect.onchange = (e) => applyAspectRatio(e.target.value);
}

// ============================================================
// v3.7: 書き出し完了プレビューモーダル & 過去の書き出し履歴
// ============================================================
function openExportPreview(url, filename = '', sizeBytes = 0) {
  if (!el.exportPreviewModal) return;
  el.exportPreviewVideo.src = url;
  el.exportDownloadLink.href = url;
  el.exportDownloadLink.download = filename || 'output.mp4';
  const mb = sizeBytes ? ` (${(sizeBytes / 1024 / 1024).toFixed(1)} MB)` : '';
  el.exportPreviewInfo.textContent = `${filename || url.split('/').pop()}${mb}`;
  el.exportPreviewModal.classList.remove('hidden');
}

if (el.closeExportPreviewBtn) {
  el.closeExportPreviewBtn.onclick = () => {
    el.exportPreviewVideo.pause();
    el.exportPreviewVideo.src = '';
    el.exportPreviewModal.classList.add('hidden');
  };
}

async function loadOutputsHistory() {
  if (!el.outputsHistoryList) return;
  el.outputsHistoryList.innerHTML = '<div style="font-size:12px;color:var(--text-muted);">読み込み中...</div>';
  try {
    const res = await fetch('/api/outputs');
    const data = await res.json();
    const files = data.files || [];
    if (!files.length) {
      el.outputsHistoryList.innerHTML = '<div style="font-size:12px;color:var(--text-muted);">書き出し履歴はまだありません。</div>';
      return;
    }
    el.outputsHistoryList.innerHTML = '';
    files.forEach(f => {
      const row = document.createElement('div');
      row.className = 'history-row';
      const mb = (f.size / 1024 / 1024).toFixed(1);
      const dt = new Date(f.mtime).toLocaleString('ja-JP');
      row.innerHTML = `
        <div class="h-meta">
          <div class="h-name">${f.name}</div>
          <div class="h-sub">${mb} MB / ${dt}</div>
        </div>
        <button class="btn btn-secondary" data-act="play">▶ 再生</button>
        <a class="btn btn-primary" href="${f.url}" download="${f.name}">⬇ 保存</a>
        <button class="btn btn-danger" data-act="del">削除</button>
      `;
      row.querySelector('[data-act="play"]').onclick = () => {
        el.outputsHistoryModal.classList.add('hidden');
        openExportPreview(f.url, f.name, f.size);
      };
      row.querySelector('[data-act="del"]').onclick = async () => {
        if (!confirm(`「${f.name}」を削除しますか？`)) return;
        await fetch(`/api/outputs/${encodeURIComponent(f.name)}`, { method: 'DELETE' });
        loadOutputsHistory();
      };
      el.outputsHistoryList.appendChild(row);
    });
  } catch (err) {
    el.outputsHistoryList.innerHTML = `<div style="font-size:12px;color:#ff7b72;">取得に失敗しました: ${err.message}</div>`;
  }
}

if (el.outputsHistoryBtn) {
  el.outputsHistoryBtn.onclick = () => {
    el.outputsHistoryModal.classList.remove('hidden');
    loadOutputsHistory();
  };
}
if (el.closeOutputsHistoryBtn) {
  el.closeOutputsHistoryBtn.onclick = () => el.outputsHistoryModal.classList.add('hidden');
}


// ============================================================
// v3.8: 書き出し設定モーダルの制御
// ============================================================
(function wireExportSettingsModal() {
  const originalExportHandler = el.exportBtn ? el.exportBtn.onclick : null;
  if (!el.exportBtn || !el.exportSettingsModal) return;

  const closeModal = () => el.exportSettingsModal.classList.add('hidden');
  if (el.closeExportSettingsBtn) el.closeExportSettingsBtn.onclick = closeModal;
  if (el.cancelExportSettingsBtn) el.cancelExportSettingsBtn.onclick = closeModal;

  el.exportBtn.onclick = () => {
    if (!state.timeline || state.timeline.length === 0) {
      alert('書き出す動画クリップがタイムラインにありません。');
      return;
    }
    el.exportSettingsModal.classList.remove('hidden');
  };

  if (el.confirmExportBtn) {
    el.confirmExportBtn.onclick = () => {
      closeModal();
      if (typeof originalExportHandler === 'function') {
        originalExportHandler();
      }
    };
  }
})();


// ============================================================
// v3.9: 書き出し中止ボタンの制御
// ============================================================
if (el.cancelExportBtn) {
  el.cancelExportBtn.onclick = async () => {
    const jobId = window.__currentExportJobId;
    if (!jobId) return;
    el.cancelExportBtn.disabled = true;
    el.cancelExportBtn.textContent = '中止中...';
    try {
      await fetch(`/api/export-cancel/${jobId}`, { method: 'POST' });
    } catch (e) {
      console.warn('Cancel request failed:', e);
    }
    if (window.__currentExportES) {
      try { window.__currentExportES.close(); } catch {}
      window.__currentExportES = null;
    }
    window.__currentExportJobId = null;
    if (el.exportCancelWrap) el.exportCancelWrap.classList.add('hidden');
    el.modalTitle.textContent = '書き出しを中止しました';
    el.modalDesc.textContent = 'FFmpeg の処理を中断しました。';
    el.downloadLink.classList.add('hidden');
    el.modalActions.classList.remove('hidden');
  };
}
