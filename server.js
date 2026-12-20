const express = require('express');
const multer = require('multer');
const ffmpeg = require('fluent-ffmpeg');
const archiver = require('archiver');
const AdmZip = require('adm-zip');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const os = require('os');
const { execFileSync } = require('child_process');

const app = express();
const PORT = 3000;

const UPLOAD_DIR = path.join(__dirname, 'uploads');
const OUTPUT_DIR = path.join(__dirname, 'outputs');
const THUMB_DIR = path.join(__dirname, 'thumbnails');
const PROXY_DIR = path.join(__dirname, 'proxies');

[UPLOAD_DIR, OUTPUT_DIR, THUMB_DIR, PROXY_DIR].forEach(dir => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

app.use(express.json({ limit: '50mb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(UPLOAD_DIR));
app.use('/thumbnails', express.static(THUMB_DIR));
app.use('/proxies', express.static(PROXY_DIR));

const jobs = new Map();
const activeExportCommands = new Map();

function resolveDimensions(resolution = '1080p', aspect = '16:9') {
  const baseH = resolution === '4k' ? 2160 : (resolution === '720p' ? 720 : 1080);
  if (aspect === '9:16') {
    const w = baseH === 2160 ? 2160 : (baseH === 720 ? 720 : 1080);
    const h = baseH === 2160 ? 3840 : (baseH === 720 ? 1280 : 1920);
    return { width: w, height: h };
  }
  if (aspect === '1:1') {
    const s = baseH === 2160 ? 2160 : (baseH === 720 ? 720 : 1080);
    return { width: s, height: s };
  }
  const w = baseH === 2160 ? 3840 : (baseH === 720 ? 1280 : 1920);
  return { width: w, height: baseH };
}

const THEME_FILTER_MAP = {
  original: '',
  film: 'eq=contrast=1.12:saturation=0.82:brightness=0.02,colorbalance=rs=0.05:gs=0.02:bs=-0.05:rh=0.04:bh=-0.04,vignette=angle=0.45',
  mono: 'hue=s=0,eq=contrast=1.08',
  sepia: 'colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131,eq=contrast=1.05',
  vivid: 'eq=contrast=1.16:saturation=1.42:brightness=0.02',
  cool: 'eq=contrast=1.06:saturation=0.92,colorbalance=rs=-0.05:bs=0.08:rh=-0.03:bh=0.06',
  noir: 'hue=s=0,eq=contrast=1.35:brightness=-0.04,vignette=angle=0.55'
};

const FONT_CANDIDATES = {
  gothic_bold: [
    '/System/Library/Fonts/ヒラギノ角ゴシック W6.ttc',
    '/System/Library/Fonts/ヒラギノ角ゴシック W8.ttc',
    '/System/Library/Fonts/Hiragino Sans GB.ttc',
    '/usr/share/fonts/google-noto-cjk/NotoSansCJK-Bold.ttc',
    '/usr/share/fonts/noto-cjk/NotoSansCJK-Bold.ttc',
    '/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc',
    '/usr/share/fonts/truetype/noto/NotoSansCJK-Bold.ttc',
    'C:\\Windows\\Fonts\\meiryob.ttc',
    'C:\\Windows\\Fonts\\YuGothB.ttc'
  ],
  gothic: [
    '/System/Library/Fonts/ヒラギノ角ゴシック W3.ttc',
    '/System/Library/Fonts/Hiragino Sans GB.ttc',
    '/usr/share/fonts/google-noto-cjk/NotoSansCJK-Regular.ttc',
    '/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc',
    '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
    '/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc',
    'C:\\Windows\\Fonts\\meiryo.ttc',
    'C:\\Windows\\Fonts\\YuGothR.ttc'
  ],
  mincho: [
    '/System/Library/Fonts/ヒラギノ明朝 ProN.ttc',
    '/System/Library/Fonts/Hiragino Mincho ProN.ttc',
    '/Library/Fonts/HiraMinProN-W3.otf',
    '/usr/share/fonts/google-noto-cjk/NotoSerifCJK-Regular.ttc',
    '/usr/share/fonts/noto-cjk/NotoSerifCJK-Regular.ttc',
    '/usr/share/fonts/opentype/noto/NotoSerifCJK-Regular.ttc',
    '/usr/share/fonts/truetype/noto/NotoSerifCJK-Regular.ttc',
    'C:\\Windows\\Fonts\\msmincho.ttc',
    'C:\\Windows\\Fonts\\YuMin.ttc'
  ],
  maru: [
    '/System/Library/Fonts/ヒラギノ丸ゴ ProN W4.ttc',
    '/Library/Fonts/Hiragino Maru Gothic ProN W4.ttc',
    '/System/Library/Fonts/Supplemental/Arial Rounded Bold.ttf',
    'C:\\Windows\\Fonts\\HGRMP.TTC',
    'C:\\Windows\\Fonts\\meiryo.ttc'
  ],
  impact: [
    '/System/Library/Fonts/Supplemental/Impact.ttf',
    '/System/Library/Fonts/Supplemental/Arial Black.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    'C:\\Windows\\Fonts\\impact.ttf',
    'C:\\Windows\\Fonts\\arialbd.ttf'
  ],
  mono: [
    '/System/Library/Fonts/Menlo.ttc',
    '/System/Library/Fonts/Supplemental/Courier New Bold.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf',
    'C:\\Windows\\Fonts\\consola.ttf',
    'C:\\Windows\\Fonts\\cour.ttf'
  ]
};

function findSystemFont(fontId = 'gothic_bold') {
  const list = [
    ...(FONT_CANDIDATES[fontId] || []),
    ...FONT_CANDIDATES.gothic_bold,
    ...FONT_CANDIDATES.gothic,
    '/System/Library/Fonts/Supplemental/Arial.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
    'C:\\Windows\\Fonts\\arial.ttf'
  ];
  return list.find(p => fs.existsSync(p)) || null;
}

const storage = multer.diskStorage({
  destination: (_, __, cb) => cb(null, UPLOAD_DIR),
  filename: (_, file, cb) => {
    const ext = path.extname(file.originalname) || '.bin';
    cb(null, `${uuidv4()}${ext}`);
  }
});
const upload = multer({ storage });
const uploadProject = multer({ dest: OUTPUT_DIR });

const probeMedia = (filePath) => new Promise((resolve, reject) => {
  ffmpeg.ffprobe(filePath, (err, metadata) => {
    if (err) return reject(err);
    const videoStream = metadata.streams.find(s => s.codec_type === 'video');
    const audioStream = metadata.streams.find(s => s.codec_type === 'audio');
    resolve({
      duration: metadata.format.duration || 0,
      width: videoStream ? videoStream.width : 1280,
      height: videoStream ? videoStream.height : 720,
      hasVideo: Boolean(videoStream),
      hasAudio: Boolean(audioStream)
    });
  });
});

function generateThumbnails(filePath, baseId, duration) {
  return new Promise((resolve) => {
    if (!duration || duration <= 0) return resolve([]);
    const count = Math.min(5, Math.max(1, Math.ceil(duration / 3)));
    const timestamps = [];
    for (let i = 0; i < count; i++) timestamps.push(((i + 0.5) / count) * duration);
    const filenames = [];
    let completed = 0;
    timestamps.forEach((ts, idx) => {
      const outName = `${baseId}_t${idx}.jpg`;
      ffmpeg(filePath)
        .screenshots({ timestamps: [ts], filename: outName, folder: THUMB_DIR, size: '160x90' })
        .on('end', () => {
          filenames[idx] = `/thumbnails/${outName}`;
          if (++completed === timestamps.length) resolve(filenames.filter(Boolean));
        })
        .on('error', () => {
          if (++completed === timestamps.length) resolve(filenames.filter(Boolean));
        });
    });
  });
}

function generateProxyVideo(filePath, baseId) {
  return new Promise((resolve) => {
    const outName = `${baseId}_proxy.mp4`;
    const outPath = path.join(PROXY_DIR, outName);
    ffmpeg(filePath)
      .outputOptions([
        '-threads 0',
        '-vf scale=-2:720',
        (resolveH264Encoder(encoder) === 'h264_videotoolbox' ? '-c:v h264_videotoolbox' : '-c:v libx264'),
        '-preset ultrafast',
        '-crf 30',
        '-c:a aac',
        '-b:a 96k',
        '-movflags +faststart'
      ])
      .on('end', () => resolve(`/proxies/${outName}`))
      .on('error', (err) => {
        console.warn('Proxy generation skipped:', err.message);
        resolve(null);
      })
      .save(outPath);
  });
}

function getDirStats(dirPath) {
  if (!fs.existsSync(dirPath)) return { files: 0, bytes: 0 };
  const entries = fs.readdirSync(dirPath);
  let bytes = 0;
  let files = 0;
  for (const name of entries) {
    const fp = path.join(dirPath, name);
    try {
      const st = fs.statSync(fp);
      if (st.isFile()) { bytes += st.size; files++; }
    } catch {}
  }
  return { files, bytes };
}

function clearDir(dirPath) {
  if (!fs.existsSync(dirPath)) return 0;
  let removed = 0;
  for (const name of fs.readdirSync(dirPath)) {
    const fp = path.join(dirPath, name);
    try {
      if (fs.statSync(fp).isFile()) { fs.unlinkSync(fp); removed++; }
    } catch {}
  }
  return removed;
}

function escapeDrawtext(text) {
  return String(text || '')
    .replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\'")
    .replace(/%/g, '\\%').replace(/\r?\n/g, ' ');
}

function escapeFontPath(fontPath) {
  return fontPath.replace(/\\/g, '/').replace(/:/g, '\\:');
}

function getFormatOptions(format, encoder = 'auto') {
  const h264Enc = resolveH264Encoder(encoder);
  const vOpts = (crfVal) => (
    h264Enc === 'h264_videotoolbox'
      ? ['-c:v h264_videotoolbox', '-b:v 8M']
      : ['-c:v libx264', '-preset veryfast', `-crf ${crfVal}`]
  );
  switch (format) {
    case 'mov':
      return { ext: 'mov', options: [...vOpts(21), '-pix_fmt yuv420p', '-c:a pcm_s16le', '-movflags +faststart'] };
    case 'mxf':
      return { ext: 'mxf', options: ['-c:v mpeg2video', '-qscale:v 2', '-pix_fmt yuv422p', '-c:a pcm_s16le', '-ar 48000', '-f mxf'] };
    case 'webm':
      return { ext: 'webm', options: ['-c:v libvpx-vp9', '-crf 32', '-b:v 0', '-c:a libopus'] };
    case 'mkv':
      return { ext: 'mkv', options: [...vOpts(23), '-c:a aac'] };
    case 'avi':
      return { ext: 'avi', options: ['-c:v mpeg4', '-qscale:v 3', '-c:a libmp3lame'] };
    case 'gif':
      return { ext: 'gif', options: ['-r 12', '-f gif'] };
    case 'mp4':
    default:
      return { ext: 'mp4', options: [...vOpts(23), '-pix_fmt yuv420p', '-c:a aac', '-movflags +faststart'] };
  }
}

// プロジェクト丸ごとZIP保存 API
app.post('/api/project/save', (req, res) => {
  const project = req.body;
  if (!project || typeof project !== 'object') {
    return res.status(400).json({ error: 'プロジェクトデータが不正です' });
  }
  const filename = `finalcut_project_${Date.now()}.zip`;
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);

  const archive = archiver('zip', { zlib: { level: 5 } });
  archive.on('error', (err) => {
    console.error('Archive error:', err);
    if (!res.headersSent) res.status(500).end();
  });
  archive.pipe(res);
  archive.append(JSON.stringify(project, null, 2), { name: 'project.json' });

  const mediaFiles = new Set();
  (project.media || []).forEach(m => m.filename && mediaFiles.add(m.filename));
  (project.timeline || []).forEach(c => c.filename && mediaFiles.add(c.filename));
  (project.overlays || []).forEach(o => o.filename && mediaFiles.add(o.filename));
  (project.bgms || []).forEach(b => b.filename && mediaFiles.add(b.filename));

  for (const fname of mediaFiles) {
    const safeName = path.basename(fname);
    const fullPath = path.join(UPLOAD_DIR, safeName);
    if (fs.existsSync(fullPath)) archive.file(fullPath, { name: `media/${safeName}` });
  }
  archive.finalize();
});

// プロジェクト丸ごとZIP読込 API
app.post('/api/project/load', uploadProject.single('projectZip'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'ZIPファイルがありません' });
  const zipPath = req.file.path;
  try {
    const zip = new AdmZip(zipPath);
    const projectEntry = zip.getEntry('project.json');
    if (!projectEntry) return res.status(400).json({ error: 'このZIPには project.json が含まれていません' });
    const project = JSON.parse(projectEntry.getData().toString('utf8'));

    for (const entry of zip.getEntries()) {
      if (!entry.isDirectory && entry.entryName.startsWith('media/')) {
        const safeName = path.basename(entry.entryName);
        if (!safeName) continue;
        const destPath = path.join(UPLOAD_DIR, safeName);
        if (!fs.existsSync(destPath)) fs.writeFileSync(destPath, entry.getData());
      }
    }

    const mediaList = Array.isArray(project.media) ? project.media : [];
    for (const m of mediaList) {
      if (m.kind === 'video' && m.filename) {
        const fp = path.join(UPLOAD_DIR, path.basename(m.filename));
        const baseId = path.parse(m.filename).name;
        if (fs.existsSync(fp)) {
          const thumbsMissing = !m.thumbnails || !m.thumbnails.length ||
            !fs.existsSync(path.join(THUMB_DIR, path.basename(m.thumbnails[0])));
          if (thumbsMissing) m.thumbnails = await generateThumbnails(fp, baseId, m.duration || 0);
          if (m.height > 720) {
            const proxyName = `${baseId}_proxy.mp4`;
            const proxyFull = path.join(PROXY_DIR, proxyName);
            m.proxyUrl = fs.existsSync(proxyFull) ? `/proxies/${proxyName}` : await generateProxyVideo(fp, baseId);
          }
        }
      }
    }

    const mediaByFilename = new Map(mediaList.map(m => [m.filename, m]));
    (project.timeline || []).forEach(c => {
      const ref = mediaByFilename.get(c.filename);
      if (ref) { c.thumbnails = ref.thumbnails || c.thumbnails || []; c.proxyUrl = ref.proxyUrl || null; }
    });
    res.json({ project });
  } catch (err) {
    console.error('Project load error:', err);
    res.status(500).json({ error: 'プロジェクトZIPの復元に失敗しました: ' + err.message });
  } finally {
    try { fs.unlinkSync(zipPath); } catch {}
  }
});


// 単一メディア素材削除API（uploads / proxies / thumbnails の該当ファイルを削除）
app.delete('/api/media/:filename', (req, res) => {
  const safeName = path.basename(req.params.filename || '');
  if (!safeName) return res.status(400).json({ error: 'ファイル名が不正です' });

  const baseId = path.parse(safeName).name;
  let removed = 0;

  // 元ファイル削除
  const uploadPath = path.join(UPLOAD_DIR, safeName);
  if (fs.existsSync(uploadPath)) {
    try { fs.unlinkSync(uploadPath); removed++; } catch {}
  }

  // プロキシ削除
  const proxyPath = path.join(PROXY_DIR, `${baseId}_proxy.mp4`);
  if (fs.existsSync(proxyPath)) {
    try { fs.unlinkSync(proxyPath); removed++; } catch {}
  }

  // サムネイル削除
  if (fs.existsSync(THUMB_DIR)) {
    for (const name of fs.readdirSync(THUMB_DIR)) {
      if (name.startsWith(`${baseId}_t`)) {
        try { fs.unlinkSync(path.join(THUMB_DIR, name)); removed++; } catch {}
      }
    }
  }

  res.json({ ok: true, removed });
});



// ============================================================
// 利用可能な H.264 エンコーダーを検出（Mac / AlmaLinux 両対応）
// ============================================================
let AVAILABLE_ENCODERS = { libx264: true, h264_videotoolbox: false };
try {
  const encOut = execFileSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8', timeout: 5000 });
  if (encOut.includes('h264_videotoolbox')) {
    AVAILABLE_ENCODERS.h264_videotoolbox = true;
  }
} catch (e) {
  console.warn('Could not probe ffmpeg encoders, defaulting to libx264.');
}

function resolveH264Encoder(requested = 'auto') {
  const canVT = process.platform === 'darwin' && AVAILABLE_ENCODERS.h264_videotoolbox;
  if (requested === 'h264_videotoolbox') {
    return canVT ? 'h264_videotoolbox' : 'libx264'; // 非対応環境は安全にフォールバック
  }
  if (requested === 'libx264') {
    return 'libx264';
  }
  // auto: Mac かつ対応していれば h264_videotoolbox、それ以外（AlmaLinux等）は libx264
  return canVT ? 'h264_videotoolbox' : 'libx264';
}

// システム情報API（Mac / AlmaLinux の動作環境確認用）
app.get('/api/health', (_, res) => {
  res.json({
    ok: true,
    version: '3.5.0',
    platform: process.platform,
    arch: process.arch,
    cpus: os.cpus().length,
    totalMemMB: Math.round(os.totalmem() / 1024 / 1024),
    freeMemMB: Math.round(os.freemem() / 1024 / 1024),
    encoders: AVAILABLE_ENCODERS,
    defaultEncoder: resolveH264Encoder('auto')
  });
});


// ============================================================
// 過去の書き出し履歴 API (/api/outputs)
// ============================================================
app.get('/api/outputs', (_, res) => {
  try {
    if (!fs.existsSync(OUTPUT_DIR)) return res.json({ files: [] });
    const list = fs.readdirSync(OUTPUT_DIR)
      .filter(f => !f.startsWith('.'))
      .map(name => {
        const full = path.join(OUTPUT_DIR, name);
        const st = fs.statSync(full);
        return {
          name,
          url: `/outputs/${encodeURIComponent(name)}`,
          size: st.size,
          mtime: st.mtimeMs
        };
      })
      .sort((a, b) => b.mtime - a.mtime);
    res.json({ files: list });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/outputs/:filename', (req, res) => {
  try {
    const safeName = path.basename(req.params.filename);
    const full = path.join(OUTPUT_DIR, safeName);
    if (fs.existsSync(full)) fs.unlinkSync(full);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ストレージ状況取得API
app.get('/api/storage', (_, res) => {
  res.json({
    uploads: getDirStats(UPLOAD_DIR),
    outputs: getDirStats(OUTPUT_DIR),
    proxies: getDirStats(PROXY_DIR),
    thumbnails: getDirStats(THUMB_DIR)
  });
});

// ストレージクリーンアップAPI
app.post('/api/storage/cleanup', (req, res) => {
  const { target = 'outputs' } = req.body;
  let removed = 0;
  if (target === 'outputs') removed += clearDir(OUTPUT_DIR);
  else if (target === 'temp') { removed += clearDir(PROXY_DIR); removed += clearDir(THUMB_DIR); }
  else if (target === 'all') {
    removed += clearDir(OUTPUT_DIR); removed += clearDir(PROXY_DIR);
    removed += clearDir(THUMB_DIR); removed += clearDir(UPLOAD_DIR);
  }
  res.json({
    removed,
    stats: {
      uploads: getDirStats(UPLOAD_DIR),
      outputs: getDirStats(OUTPUT_DIR),
      proxies: getDirStats(PROXY_DIR),
      thumbnails: getDirStats(THUMB_DIR)
    }
  });
});

// メディアアップロードAPI
app.post('/api/upload', upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'ファイルがありません' });
  try {
    const id = path.parse(req.file.filename).name;
    const mime = req.file.mimetype || '';
    if (mime.startsWith('image/')) {
      return res.json({
        id, filename: req.file.filename, originalName: req.file.originalname,
        url: `/uploads/${req.file.filename}`, proxyUrl: null, kind: 'image', duration: 5,
        hasVideo: false, hasAudio: false, thumbnails: [`/uploads/${req.file.filename}`]
      });
    }
    const meta = await probeMedia(req.file.path);
    const kind = meta.hasVideo ? 'video' : 'audio';
    const thumbnails = kind === 'video' ? await generateThumbnails(req.file.path, id, meta.duration) : [];
    const proxyUrl = (kind === 'video' && meta.height > 720) ? await generateProxyVideo(req.file.path, id) : null;
    res.json({
      id, filename: req.file.filename, originalName: req.file.originalname,
      url: `/uploads/${req.file.filename}`, proxyUrl, kind, thumbnails, ...meta
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'メディアの解析に失敗しました' });
  }
});


// ============================================================
// ローカル Whisper 自動文字起こし API（@huggingface/transformers）
// ============================================================
let whisperPipeline = null;
let whisperModelLoaded = null;

async function getWhisperPipeline(modelName = 'Xenova/whisper-small') {
  if (whisperPipeline && whisperModelLoaded === modelName) return whisperPipeline;
  const { pipeline } = await import('@huggingface/transformers');
  whisperPipeline = await pipeline('automatic-speech-recognition', modelName);
  whisperModelLoaded = modelName;
  return whisperPipeline;
}

// 動画/音声から 16kHz モノラル PCM (Float32Array) を FFmpeg で抽出
function extractPcmFloat32(filePath) {
  return new Promise((resolve, reject) => {
    const outPath = path.join(OUTPUT_DIR, `tmp_asr_${uuidv4()}.f32le`);
    ffmpeg(filePath)
      .noVideo()
      .audioChannels(1)
      .audioFrequency(16000)
      .format('f32le')
      .output(outPath)
      .on('end', () => {
        try {
          const buf = fs.readFileSync(outPath);
          const floats = new Float32Array(
            buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
          );
          fs.unlinkSync(outPath);
          resolve(floats);
        } catch (err) {
          try { fs.unlinkSync(outPath); } catch {}
          reject(err);
        }
      })
      .on('error', (err) => {
        try { fs.unlinkSync(outPath); } catch {}
        reject(err);
      })
      .run();
  });
}

app.post('/api/transcribe', async (req, res) => {
  const {
    filename,
    language = 'japanese',
    model = 'Xenova/whisper-small'
  } = req.body;

  if (!filename) return res.status(400).json({ error: 'filename が必要です' });
  const safeName = path.basename(filename);
  const filePath = path.join(UPLOAD_DIR, safeName);
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'ファイルが見つかりません' });

  try {
    const audioData = await extractPcmFloat32(filePath);
    const transcriber = await getWhisperPipeline(model);

    const options = {
      chunk_length_s: 30,
      stride_length_s: 5,
      return_timestamps: true,
      task: 'transcribe'
    };
    if (language && language !== 'auto') {
      options.language = language;
    }

    const result = await transcriber(audioData, options);
    const chunks = Array.isArray(result.chunks) && result.chunks.length > 0
      ? result.chunks
          .map(ch => ({
            text: String(ch.text || '').trim(),
            start: Array.isArray(ch.timestamp) ? Number(ch.timestamp[0] || 0) : 0,
            end: Array.isArray(ch.timestamp) && ch.timestamp[1] !== null
              ? Number(ch.timestamp[1])
              : Number(ch.timestamp?.[0] || 0) + 3.0
          }))
          .filter(ch => ch.text.length > 0)
      : (result.text
          ? [{ text: String(result.text).trim(), start: 0, end: 3.0 }]
          : []);

    res.json({ text: String(result.text || '').trim(), chunks });
  } catch (err) {
    console.error('Transcribe error:', err);
    res.status(500).json({ error: '文字起こしに失敗しました: ' + err.message });
  }
});


// ============================================================
// キーフレーム補間式ビルダー（FFmpeg drawtext / overlay 用）
// ============================================================
function buildKeyframeExpr(keyframes, prop, fallback, startNum, varPrefix = 't') {
  if (!Array.isArray(keyframes) || keyframes.length < 2) {
    return String(fallback);
  }
  const sorted = [...keyframes]
    .filter(k => k && typeof k.time === 'number' && typeof k[prop] === 'number')
    .sort((a, b) => a.time - b.time);
  if (sorted.length < 2) return String(sorted[0]?.[prop] ?? fallback);

  // 最大8点までに間引いてFFmpegの式長を安全に保つ
  let pts = sorted;
  if (sorted.length > 8) {
    pts = [];
    for (let i = 0; i < 8; i++) {
      const idx = Math.round((i / 7) * (sorted.length - 1));
      pts.push(sorted[idx]);
    }
  }

  let expr = String(Number(pts[pts.length - 1][prop]).toFixed(4));
  for (let i = pts.length - 2; i >= 0; i--) {
    const a = pts[i];
    const b = pts[i + 1];
    const t0 = (startNum + a.time).toFixed(3);
    const t1 = (startNum + b.time).toFixed(3);
    const v0 = Number(a[prop]);
    const v1 = Number(b[prop]);
    const dt = Math.max(0.001, b.time - a.time).toFixed(3);
    const seg = `${v0.toFixed(4)}+(${(v1 - v0).toFixed(4)})*min(max((${varPrefix}-${t0})/${dt},0),1)`;
    if (i === 0) {
      expr = `if(lte(${varPrefix},${t1}),${seg},${expr})`;
    } else {
      expr = `if(lte(${varPrefix},${t1}),${seg},${expr})`;
    }
  }
  return expr;
}


// 書き出し中止API
app.post('/api/export-cancel/:jobId', (req, res) => {
  const { jobId } = req.params;
  const job = jobs.get(jobId);
  const cmd = activeExportCommands.get(jobId);
  if (!job) return res.status(404).json({ error: 'ジョブが見つかりません' });

  job.status = 'cancelled';
  job.error = 'ユーザーによって中止されました';
  if (cmd) {
    try {
      cmd.kill('SIGKILL');
    } catch (e) {
      console.warn('Cancel kill warning:', e.message);
    }
    activeExportCommands.delete(jobId);
  }
  res.json({ ok: true });
});

// 書き出し進捗SSE
app.get('/api/export-progress/:jobId', (req, res) => {
  const { jobId } = req.params;
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
  const timer = setInterval(() => {
    const job = jobs.get(jobId);
    if (!job) return;
    res.write(`data: ${JSON.stringify(job)}\n\n`);
    if (job.status === 'done' || job.status === 'error') { clearInterval(timer); res.end(); }
  }, 300);
  req.on('close', () => clearInterval(timer));
});

// 書き出しAPI（画像・テロップを zIndex 順に合成）
app.post('/api/export', (req, res) => {
  const {
    clips = [], texts = [], overlays = [], effects = [], bgms = [], ses = [],
    resolution = '1080p', aspect = '16:9', format = 'mp4', encoder = 'auto',
    theme = 'original', autoDucking = false, denoise = false, normalize = false
  } = req.body;

  if (!clips.length) return res.status(400).json({ error: 'タイムラインに動画クリップがありません' });

  const jobId = uuidv4();
  jobs.set(jobId, { status: 'processing', percent: 0, filename: null, downloadUrl: null, error: null });
  res.json({ jobId });

  const { width: W, height: H } = resolveDimensions(resolution, aspect);
  const resScale = Math.min(W, H) / 720;
  const fmtCfg = getFormatOptions(format, encoder);

  const outputFilename = `export_${resolution}_${Date.now()}.${fmtCfg.ext}`;
  const outputPath = path.join(OUTPUT_DIR, outputFilename);

  const command = ffmpeg();
  activeExportCommands.set(jobId, command);
  const uniqueFiles = [...new Set([
    ...clips.map(c => c.filename),
    ...overlays.map(o => o.filename),
    ...bgms.map(b => b.filename),
    ...ses.map(s => s.filename)
  ])];
  const fileIndexMap = {};
  uniqueFiles.forEach((fname, idx) => {
    fileIndexMap[fname] = idx;
    command.input(path.join(UPLOAD_DIR, fname));
  });

  const filters = [];
  const concatInputs = [];

  clips.forEach((clip, i) => {
    const idx = fileIndexMap[clip.filename];
    const start = Number(clip.inPoint).toFixed(3);
    const end = Number(clip.outPoint).toFixed(3);
    const speed = Number(clip.speed || 1);
    const volume = clip.audioDetached ? 0 : Number(clip.volume ?? 1);
    const effDur = Math.max(0.1, (clip.outPoint - clip.inPoint) / speed);

    let geom = '';
    if (clip.rotate === 90) geom += ',transpose=1';
    else if (clip.rotate === 180) geom += ',transpose=2,transpose=2';
    else if (clip.rotate === 270) geom += ',transpose=2';
    if (clip.flipH) geom += ',hflip';
    if (clip.reverse) geom += ',reverse';

    const bright = Number(clip.brightness ?? 0).toFixed(2);
    const cont = Number(clip.contrast ?? 1).toFixed(2);
    const sat = Number(clip.saturation ?? 1).toFixed(2);
    const eqFilter = (bright !== '0.00' || cont !== '1.00' || sat !== '1.00')
      ? `,eq=brightness=${bright}:contrast=${cont}:saturation=${sat}` : '';

    filters.push(
      `[${idx}:v]trim=start=${start}:end=${end},setpts=(PTS-STARTPTS)/${speed}${geom},scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,setsar=1${eqFilter}[v${i}]`
    );

    if (clip.hasAudio && format !== 'gif' && volume > 0) {
      const atempo = Math.min(Math.max(speed, 0.5), 2.0);
      const aDenoise = denoise ? ',afftdn=nf=-25' : '';
      filters.push(`[${idx}:a]atrim=start=${start}:end=${end},asetpts=PTS-STARTPTS,atempo=${atempo}${aDenoise},volume=${volume}[a${i}]`);
    } else {
      filters.push(`anullsrc=channel_layout=stereo:sample_rate=44100:d=${effDur.toFixed(3)}[a${i}]`);
    }
    concatInputs.push(`[v${i}][a${i}]`);
  });

  filters.push(`${concatInputs.join('')}concat=n=${clips.length}:v=1:a=1[basev][basea]`);

  let currentV = 'basev';
  const themeFilter = THEME_FILTER_MAP[theme] || '';
  if (themeFilter) { filters.push(`[${currentV}]${themeFilter}[themedv]`); currentV = 'themedv'; }

  // エフェクト（モザイク/ぼかし/黒塗り等）・画像オーバーレイ・テロップを zIndex の昇順で統合合成
  const visualLayers = [
    ...effects.map((item, idx) => ({ kind: 'effect', item, zIndex: Number(item.zIndex ?? 5), order: idx })),
    ...overlays.map((item, idx) => ({ kind: 'overlay', item, zIndex: Number(item.zIndex ?? 1), order: effects.length + idx })),
    ...texts.map((item, idx) => ({ kind: 'text', item, zIndex: Number(item.zIndex ?? 10), order: effects.length + overlays.length + idx }))
  ].sort((a, b) => (a.zIndex - b.zIndex) || (a.order - b.order));

  visualLayers.forEach((layer, i) => {
    const nextV = `ly${i}`;
    if (layer.kind === 'effect') {
      const ef = layer.item;
      const startNum = Math.max(0, Number(ef.start || 0));
      const endNum = startNum + Math.max(0.2, Number(ef.duration || 3));
      const enableExpr = `between(t,${startNum.toFixed(3)},${endNum.toFixed(3)})`;
      const xPct = Math.max(0, Math.min(100, Number(ef.x ?? 50))) / 100;
      const yPct = Math.max(0, Math.min(100, Number(ef.y ?? 50))) / 100;
      const wPct = Math.max(2, Math.min(100, Number(ef.w ?? 25))) / 100;
      const hPct = Math.max(2, Math.min(100, Number(ef.h ?? 20))) / 100;

      // 矩形の左上座標と幅・高さを偶数に丸めて計算
      let bw = Math.max(8, Math.round(W * wPct));
      let bh = Math.max(8, Math.round(H * hPct));
      if (bw % 2 !== 0) bw -= 1;
      if (bh % 2 !== 0) bh -= 1;
      const bx = Math.max(0, Math.min(W - bw, Math.round(W * xPct - bw / 2)));
      const by = Math.max(0, Math.min(H - bh, Math.round(H * yPct - bh / 2)));
      const hasEfKf = Array.isArray(ef.keyframes) && ef.keyframes.length >= 2;
      const efXExpr = hasEfKf ? `W*(${buildKeyframeExpr(ef.keyframes, 'x', ef.x ?? 50, startNum, 't')})/100-w/2` : String(bx);
      const efYExpr = hasEfKf ? `H*(${buildKeyframeExpr(ef.keyframes, 'y', ef.y ?? 50, startNum, 't')})/100-h/2` : String(by);
      const strength = Math.max(2, Math.min(40, Number(ef.strength ?? 14)));
      const efType = ef.effectType || 'mosaic';

      if (efType === 'solid') {
        const col = String(ef.color || '#000000').replace('#', '0x');
        const op = Math.max(0.1, Math.min(1, Number(ef.opacity ?? 1))).toFixed(2);
        filters.push(`[${currentV}]drawbox=x=${bx}:y=${by}:w=${bw}:h=${bh}:color=${col}@${op}:t=fill:enable='${enableExpr}'[${nextV}]`);
      } else if (efType === 'darken') {
        const op = Math.max(0.1, Math.min(0.95, Number(ef.opacity ?? 0.65))).toFixed(2);
        filters.push(`[${currentV}]drawbox=x=${bx}:y=${by}:w=${bw}:h=${bh}:color=black@${op}:t=fill:enable='${enableExpr}'[${nextV}]`);
      } else {
        // crop で切り出した領域にモザイク / ぼかし / 色反転を適用して overlay
        const baseLbl = `efbase${i}`;
        const cropLbl = `efcrop${i}`;
        const procLbl = `efproc${i}`;
        filters.push(`[${currentV}]split=2[${baseLbl}][${cropLbl}]`);
        if (efType === 'mosaic') {
          const mw = Math.max(2, Math.round(bw / strength));
          const mh = Math.max(2, Math.round(bh / strength));
          filters.push(`[${cropLbl}]crop=${bw}:${bh}:${bx}:${by},scale=${mw}:${mh}:flags=neighbor,scale=${bw}:${bh}:flags=neighbor[${procLbl}]`);
        } else if (efType === 'blur') {
          const rad = Math.max(2, Math.min(25, Math.round(strength * 0.8)));
          filters.push(`[${cropLbl}]crop=${bw}:${bh}:${bx}:${by},boxblur=${rad}:2[${procLbl}]`);
        } else if (efType === 'invert') {
          filters.push(`[${cropLbl}]crop=${bw}:${bh}:${bx}:${by},negate[${procLbl}]`);
        } else {
          filters.push(`[${cropLbl}]crop=${bw}:${bh}:${bx}:${by}[${procLbl}]`);
        }
        filters.push(`[${baseLbl}][${procLbl}]overlay=x='${efXExpr}':y='${efYExpr}':enable='${enableExpr}'[${nextV}]`);
      }
    } else if (layer.kind === 'overlay') {
      const ov = layer.item;
      const idx = fileIndexMap[ov.filename];
      const imgLbl = `img${i}`;
      const startNum = Math.max(0, Number(ov.start || 0));
      const endNum = startNum + Math.max(0.2, Number(ov.duration || 5));
      const targetW = Math.max(16, Math.round(W * (Number(ov.scale || 25) / 100)));
      const opacity = Math.max(0, Math.min(1, Number(ov.opacity ?? 1)));
      const xPct = Math.max(0, Math.min(100, Number(ov.x ?? 50))) / 100;
      const yPct = Math.max(0, Math.min(100, Number(ov.y ?? 50))) / 100;
      filters.push(`[${idx}:v]scale=${targetW}:-1,format=rgba,colorchannelmixer=aa=${opacity.toFixed(2)}[${imgLbl}]`);
      const hasOvKf = Array.isArray(ov.keyframes) && ov.keyframes.length >= 2;
      const ovXExpr = hasOvKf ? `W*(${buildKeyframeExpr(ov.keyframes, 'x', ov.x ?? 50, startNum, 't')})/100-w/2` : `W*${xPct.toFixed(4)}-w/2`;
      const ovYExpr = hasOvKf ? `H*(${buildKeyframeExpr(ov.keyframes, 'y', ov.y ?? 50, startNum, 't')})/100-h/2` : `H*${yPct.toFixed(4)}-h/2`;
      filters.push(`[${currentV}][${imgLbl}]overlay=x='${ovXExpr}':y='${ovYExpr}':enable='between(t,${startNum.toFixed(3)},${endNum.toFixed(3)})'[${nextV}]`);
    } else {
      const t = layer.item;
      const startNum = Math.max(0, Number(t.start || 0));
      const durNum = Math.max(0.2, Number(t.duration || 3));
      const endNum = startNum + durNum;
      const fontSize = Math.max(12, Math.round(Number(t.fontSize || 42) * resScale));
      const color = String(t.color || '#ffffff').replace('#', '0x');
      const xPct = Math.max(0, Math.min(100, Number(t.x ?? 50))) / 100;
      const yPct = Math.max(0, Math.min(100, Number(t.y ?? 86))) / 100;
      const fontPath = findSystemFont(t.fontFamily || 'gothic_bold');
      const fontOpt = fontPath ? `fontfile='${escapeFontPath(fontPath)}':` : '';
      const outlineW = Math.round(Number(t.outlineWidth || 0) * resScale);
      const borderOpt = outlineW > 0 ? `:borderw=${outlineW}:bordercolor=${String(t.outlineColor || '#000000').replace('#', '0x')}` : '';
      const shadowOffset = Math.max(1, Math.round(3 * resScale));
      const shadowOpt = t.shadow ? `:shadowx=${shadowOffset}:shadowy=${shadowOffset}:shadowcolor=black@0.75` : '';
      const boxOpacity = Number(t.boxOpacity ?? 0.55);
      const boxPad = Math.max(2, Math.round(10 * resScale));
      const boxOpt = boxOpacity > 0 ? `:box=1:boxcolor=black@${boxOpacity.toFixed(2)}:boxborderw=${boxPad}` : ':box=0';
      const fade = Math.max(0, Math.min(Number(t.fadeDuration || 0), durNum / 2));
      const alphaOpt = fade > 0.05 ? `:alpha='if(lt(t,${startNum.toFixed(3)}+${fade.toFixed(3)}),(t-${startNum.toFixed(3)})/${fade.toFixed(3)},if(gt(t,${endNum.toFixed(3)}-${fade.toFixed(3)}),(${endNum.toFixed(3)}-t)/${fade.toFixed(3)},1))'` : '';
      filters.push(
        `[${currentV}]drawtext=${fontOpt}text='${escapeDrawtext(t.text)}':fontsize=${fontSize}:fontcolor=${color}${borderOpt}${shadowOpt}${boxOpt}${alphaOpt}:x='${(Array.isArray(t.keyframes) && t.keyframes.length >= 2) ? `w*(${buildKeyframeExpr(t.keyframes, 'x', t.x ?? 50, startNum, 't')})/100-text_w/2` : `w*${xPct.toFixed(4)}-text_w/2`}':y='${(Array.isArray(t.keyframes) && t.keyframes.length >= 2) ? `h*(${buildKeyframeExpr(t.keyframes, 'y', t.y ?? 86, startNum, 't')})/100-text_h/2` : `h*${yPct.toFixed(4)}-text_h/2`}':enable='between(t,${startNum.toFixed(3)},${endNum.toFixed(3)})'[${nextV}]`
      );
    }
    currentV = nextV;
  });

  let currentA = 'basea';
  const extraAudioLabels = [];
  bgms.forEach((b, i) => {
    const idx = fileIndexMap[b.filename];
    const inPt = Number(b.inPoint || 0);
    const outPt = Number(b.outPoint || b.sourceDuration);
    const dur = Math.max(0.2, outPt - inPt);
    const fi = Math.max(0, Math.min(Number(b.fadeIn || 0), dur / 2));
    const fo = Math.max(0, Math.min(Number(b.fadeOut || 0), dur / 2));
    let fadeStr = '';
    if (fi > 0.05) fadeStr += `,afade=t=in:st=0:d=${fi.toFixed(2)}`;
    if (fo > 0.05) fadeStr += `,afade=t=out:st=${Math.max(0, dur - fo).toFixed(2)}:d=${fo.toFixed(2)}`;
    const delayMs = Math.max(0, Math.round(Number(b.start || 0) * 1000));
    const label = `bgm${i}`;
    filters.push(`[${idx}:a]atrim=start=${inPt.toFixed(3)}:end=${outPt.toFixed(3)},asetpts=PTS-STARTPTS,volume=${Number(b.volume ?? 0.4)}${fadeStr},adelay=${delayMs}|${delayMs}[${label}]`);
    extraAudioLabels.push(`[${label}]`);
  });

  if (format !== 'gif') {
    if (extraAudioLabels.length > 0) {
      const mixInputs = ['[basea]', ...extraAudioLabels];
      filters.push(`${mixInputs.join('')}amix=inputs=${mixInputs.length}:duration=first:dropout_transition=2[mixa]`);
      currentA = 'mixa';
    }
    if (normalize) {
      filters.push(`[${currentA}]loudnorm=I=-16:TP=-1.5:LRA=11[outa]`);
      currentA = 'outa';
    }
  }

  const outMaps = format === 'gif' ? [currentV] : [currentV, currentA];

  command
    .complexFilter(filters, outMaps)
    .outputOptions(fmtCfg.options)
    .on('progress', (p) => {
      const pct = Math.min(99, Math.max(1, Math.round(p.percent || 0)));
      jobs.set(jobId, { status: 'processing', percent: pct, filename: null, downloadUrl: null, error: null });
    })
    .on('end', () => {
      activeExportCommands.delete(jobId);
      if (jobs.get(jobId)?.status === 'cancelled') return;
      jobs.set(jobId, { status: 'done', percent: 100, filename: outputFilename, downloadUrl: `/api/download/${outputFilename}`, error: null });
    })
    .on('error', (err) => {
      console.error('FFmpeg Error:', err);
      activeExportCommands.delete(jobId);
      if (jobs.get(jobId)?.status === 'cancelled') return;
      jobs.set(jobId, { status: 'error', percent: 0, filename: null, downloadUrl: null, error: err.message });
    })
    .save(outputPath);
});

app.get('/api/download/:filename', (req, res) => {
  const filePath = path.join(OUTPUT_DIR, req.params.filename);
  if (!fs.existsSync(filePath)) return res.status(404).send('File not found');
  res.download(filePath);
});

app.listen(PORT, () => {
  console.log(`movie editor v4.1 running at http://localhost:${PORT}`);
});
