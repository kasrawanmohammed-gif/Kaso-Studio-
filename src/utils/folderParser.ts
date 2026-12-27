import type {
  AudioAsset,
  BriefAsset,
  FontAsset,
  ProjectAssets,
  ReferenceAsset,
  VideoAsset,
} from '../shared/types.ts';

interface ScannedFile {
  file: File;
  relativePath: string;
}

const VIDEO_EXTS = new Set(['mp4', 'mov', 'webm', 'm4v', 'mkv', 'avi']);
const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp']);
const FONT_EXTS = new Set(['ttf', 'otf', 'woff2']);
const AUDIO_EXTS = new Set(['wav', 'mp3', 'm4a', 'aac', 'ogg', 'flac']);

function getExt(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx >= 0 ? name.slice(idx + 1).toLowerCase() : '';
}

function classifyPath(relativePath: string, ext: string): 'raw_videos' | 'fonts' | 'references' | 'audio' | 'brief' | 'other' {
  const lower = relativePath.toLowerCase();
  const base = lower.split('/').pop() ?? lower;

  if (base === 'brief.md' || base === 'brief.txt' || base.includes('brief') && (ext === 'md' || ext === 'txt')) {
    return 'brief';
  }
  if (FONT_EXTS.has(ext) || lower.includes('/fonts/') || lower.startsWith('fonts/')) {
    if (FONT_EXTS.has(ext)) return 'fonts';
  }
  if (AUDIO_EXTS.has(ext) || lower.includes('/audio/') || lower.startsWith('audio/')) {
    if (AUDIO_EXTS.has(ext)) return 'audio';
  }
  if (VIDEO_EXTS.has(ext)) return 'raw_videos';
  if (IMAGE_EXTS.has(ext)) {
    if (lower.includes('raw_videos') || lower.includes('clips') || lower.includes('footage')) {
      return 'raw_videos';
    }
    return 'references';
  }
  return 'other';
}

function sanitizeFontFamily(filename: string): string {
  return filename
    .replace(/\.(ttf|otf|woff2)$/i, '')
    .replace(/[-_](regular|bold|semibold|medium|light|italic|black|variable)$/i, '')
    .replace(/[-_]+/g, ' ')
    .trim() || 'CustomFont';
}

async function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

async function extractVideoMetadata(file: File): Promise<{
  durationSec: number;
  width: number;
  height: number;
  thumbnailUrl: string;
}> {
  const url = URL.createObjectURL(file);
  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;

    const fallback = () => {
      URL.revokeObjectURL(url);
      resolve({ durationSec: 5, width: 1920, height: 1080, thumbnailUrl: '' });
    };

    const timer = window.setTimeout(fallback, 4000);

    video.onloadedmetadata = () => {
      const targetTime = Math.min(1, Math.max(0.1, (video.duration || 4) * 0.2));
      video.currentTime = targetTime;
    };

    video.onseeked = () => {
      window.clearTimeout(timer);
      const canvas = document.createElement('canvas');
      const w = 640;
      const h = Math.max(240, Math.round((video.videoHeight || 1080) * (w / (video.videoWidth || 1920))));
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      let thumbnailUrl = '';
      if (ctx) {
        ctx.drawImage(video, 0, 0, w, h);
        thumbnailUrl = canvas.toDataURL('image/jpeg', 0.8);
      }
      const result = {
        durationSec: Number.isFinite(video.duration) && video.duration > 0 ? Number(video.duration.toFixed(1)) : 5,
        width: video.videoWidth || 1920,
        height: video.videoHeight || 1080,
        thumbnailUrl,
      };
      URL.revokeObjectURL(url);
      resolve(result);
    };

    video.onerror = () => {
      window.clearTimeout(timer);
      fallback();
    };

    video.src = url;
  });
}

function rgbToHex(r: number, g: number, b: number): string {
  return (
    '#' +
    [r, g, b]
      .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

async function extractImagePaletteAndSize(dataUrl: string): Promise<{
  width: number;
  height: number;
  palette: string[];
}> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const sampleW = 64;
      const sampleH = 48;
      const canvas = document.createElement('canvas');
      canvas.width = sampleW;
      canvas.height = sampleH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve({ width: img.naturalWidth, height: img.naturalHeight, palette: ['#161A20', '#5E503D', '#C98A3E', '#E7E1D6'] });
        return;
      }
      ctx.drawImage(img, 0, 0, sampleW, sampleH);
      const data = ctx.getImageData(0, 0, sampleW, sampleH).data;

      // Quantize RGB into coarse buckets to find 5 representative colors sorted by luminance
      const buckets = new Map<string, { count: number; r: number; g: number; b: number }>();
      for (let i = 0; i < data.length; i += 8) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const key = `${Math.floor(r / 32)}_${Math.floor(g / 32)}_${Math.floor(b / 32)}`;
        const existing = buckets.get(key);
        if (existing) {
          existing.count += 1;
          existing.r += r;
          existing.g += g;
          existing.b += b;
        } else {
          buckets.set(key, { count: 1, r, g, b });
        }
      }

      const sorted = Array.from(buckets.values())
        .sort((a, b) => b.count - a.count)
        .slice(0, 12)
        .map((b) => ({
          r: b.r / b.count,
          g: b.g / b.count,
          b: b.b / b.count,
          lum: (0.299 * b.r + 0.587 * b.g + 0.114 * b.b) / b.count,
        }));

      // Pick up to 5 visually distinct swatches
      const chosen: typeof sorted = [];
      for (const c of sorted) {
        const tooClose = chosen.some(
          (prev) => Math.hypot(prev.r - c.r, prev.g - c.g, prev.b - c.b) < 42
        );
        if (!tooClose) chosen.push(c);
        if (chosen.length >= 5) break;
      }

      chosen.sort((a, b) => a.lum - b.lum);
      resolve({
        width: img.naturalWidth || 1200,
        height: img.naturalHeight || 900,
        palette: chosen.length > 0 ? chosen.map((c) => rgbToHex(c.r, c.g, c.b)) : ['#161A20', '#5E503D', '#C98A3E', '#E7E1D6'],
      });
    };
    img.onerror = () => {
      resolve({ width: 1200, height: 900, palette: ['#161A20', '#5E503D', '#C98A3E', '#E7E1D6'] });
    };
    img.src = dataUrl;
  });
}

async function extractAudioInfo(file: File): Promise<{ durationSec: number; peaks: number[] }> {
  try {
    const buffer = await file.arrayBuffer();
    const audioCtx = new AudioContext();
    const decoded = await audioCtx.decodeAudioData(buffer.slice(0));
    const raw = decoded.getChannelData(0);
    const barCount = 96;
    const blockSize = Math.max(1, Math.floor(raw.length / barCount));
    const peaks: number[] = [];
    for (let i = 0; i < barCount; i++) {
      let max = 0;
      const start = i * blockSize;
      for (let j = 0; j < blockSize && start + j < raw.length; j += 4) {
        const abs = Math.abs(raw[start + j]);
        if (abs > max) max = abs;
      }
      peaks.push(Number(Math.min(1, Math.max(0.08, max)).toFixed(2)));
    }
    void audioCtx.close();
    return { durationSec: Number(decoded.duration.toFixed(1)), peaks };
  } catch {
    return {
      durationSec: 16,
      peaks: Array.from({ length: 96 }, (_, i) => Number((0.25 + 0.5 * Math.abs(Math.sin(i * 0.3))).toFixed(2))),
    };
  }
}

export async function traverseDataTransferItems(items: DataTransferItemList): Promise<ScannedFile[]> {
  const results: ScannedFile[] = [];

  async function readEntry(entry: FileSystemEntry, prefix = ''): Promise<void> {
    if (entry.isFile) {
      const fileEntry = entry as FileSystemFileEntry;
      await new Promise<void>((resolve) => {
        fileEntry.file(
          (file) => {
            results.push({ file, relativePath: prefix ? `${prefix}/${file.name}` : file.name });
            resolve();
          },
          () => resolve()
        );
      });
    } else if (entry.isDirectory) {
      const dirEntry = entry as FileSystemDirectoryEntry;
      const reader = dirEntry.createReader();
      const nextPrefix = prefix ? `${prefix}/${dirEntry.name}` : dirEntry.name;
      await new Promise<void>((resolve) => {
        const readBatch = () => {
          reader.readEntries(
            async (entries) => {
              if (!entries.length) {
                resolve();
                return;
              }
              for (const child of entries) {
                await readEntry(child, nextPrefix);
              }
              readBatch();
            },
            () => resolve()
          );
        };
        readBatch();
      });
    }
  }

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const entry = item.webkitGetAsEntry?.();
    if (entry) {
      await readEntry(entry);
    } else {
      const f = item.getAsFile();
      if (f) results.push({ file: f, relativePath: f.name });
    }
  }

  return results;
}

export function fileListToScannedFiles(fileList: FileList): ScannedFile[] {
  const out: ScannedFile[] = [];
  for (let i = 0; i < fileList.length; i++) {
    const f = fileList[i];
    const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
    out.push({ file: f, relativePath: rel });
  }
  return out;
}

export async function parseProjectFolder(
  scanned: ScannedFile[],
  existing?: ProjectAssets
): Promise<{ assets: ProjectAssets; importedCount: number; skippedCount: number }> {
  const rawVideos: VideoAsset[] = existing ? [...existing.rawVideos] : [];
  const fonts: FontAsset[] = existing ? [...existing.fonts] : [];
  const references: ReferenceAsset[] = existing ? [...existing.references] : [];
  const audio: AudioAsset[] = existing ? [...existing.audio] : [];
  let brief: BriefAsset = existing
    ? { ...existing.brief }
    : { filename: 'brief.md', relativePath: 'brief.md', content: '' };

  let projectName = existing?.projectName ?? 'uploaded-project';
  let importedCount = 0;
  let skippedCount = 0;

  if (scanned.length > 0) {
    const firstPart = scanned[0].relativePath.split('/')[0];
    if (firstPart && !firstPart.includes('.') && !['raw_videos', 'fonts', 'references', 'audio'].includes(firstPart.toLowerCase())) {
      projectName = firstPart;
    }
  }

  for (let idx = 0; idx < scanned.length; idx++) {
    const { file, relativePath } = scanned[idx];
    if (file.name.startsWith('.') || relativePath.includes('__MACOSX')) {
      skippedCount += 1;
      continue;
    }
    const ext = getExt(file.name);
    const category = classifyPath(relativePath, ext);
    const idSuffix = `${Date.now().toString(36)}-${idx}`;

    if (category === 'brief') {
      const text = await file.text();
      brief = { filename: file.name, relativePath, content: text };
      importedCount += 1;
    } else if (category === 'raw_videos') {
      if (IMAGE_EXTS.has(ext)) {
        const dataUrl = await readFileAsDataUrl(file);
        const meta = await extractImagePaletteAndSize(dataUrl);
        rawVideos.push({
          id: `clip-u-${idSuffix}`,
          name: file.name,
          relativePath,
          url: dataUrl,
          thumbnailUrl: dataUrl,
          mimeType: file.type || `image/${ext}`,
          isImageProxy: true,
          durationSec: 4.5,
          width: meta.width,
          height: meta.height,
          fps: 24,
          sizeBytes: file.size,
          notes: 'Image plate staged as video clip.',
        });
      } else {
        const meta = await extractVideoMetadata(file);
        const objectUrl = URL.createObjectURL(file);
        rawVideos.push({
          id: `clip-u-${idSuffix}`,
          name: file.name,
          relativePath,
          url: meta.thumbnailUrl || objectUrl,
          thumbnailUrl: meta.thumbnailUrl || objectUrl,
          mimeType: file.type || `video/${ext}`,
          isImageProxy: false,
          durationSec: meta.durationSec,
          width: meta.width,
          height: meta.height,
          fps: 24,
          sizeBytes: file.size,
          notes: 'Ingested video clip.',
        });
      }
      importedCount += 1;
    } else if (category === 'references') {
      const dataUrl = await readFileAsDataUrl(file);
      const { width, height, palette } = await extractImagePaletteAndSize(dataUrl);
      references.push({
        id: `ref-u-${idSuffix}`,
        name: file.name,
        relativePath,
        url: dataUrl,
        mimeType: file.type || `image/${ext}`,
        width,
        height,
        palette,
        lightingMood: 'Extracted from uploaded moodboard frame.',
        typographyVibe: 'Ready for Gemini multimodal direction.',
        sizeBytes: file.size,
      });
      importedCount += 1;
    } else if (category === 'fonts') {
      const familyName = sanitizeFontFamily(file.name);
      const fontUrl = URL.createObjectURL(file);
      let loaded = false;
      try {
        const fontFace = new FontFace(familyName, `url(${fontUrl})`);
        await fontFace.load();
        document.fonts.add(fontFace);
        loaded = true;
      } catch {
        loaded = false;
      }
      const supportsRtl = /arabic|kurd|sorani|persian|farsi|vazir|naskh|rudaw|nrt|raboon|noto|cairo|tajawal|amiri|ibmplexarabic|kufi|rtl/i.test(
        file.name
      );
      fonts.push({
        id: `font-u-${idSuffix}`,
        name: file.name,
        relativePath,
        familyName,
        format: (ext as 'ttf' | 'otf' | 'woff2') || 'ttf',
        supportsRtl,
        url: fontUrl,
        sizeBytes: file.size,
        loaded,
      });
      importedCount += 1;
    } else if (category === 'audio') {
      const info = await extractAudioInfo(file);
      audio.push({
        id: `aud-u-${idSuffix}`,
        name: file.name,
        relativePath,
        url: URL.createObjectURL(file),
        durationSec: info.durationSec,
        bpm: 96,
        sizeBytes: file.size,
        waveformPeaks: info.peaks,
      });
      importedCount += 1;
    } else {
      skippedCount += 1;
    }
  }

  return {
    assets: { projectName, rawVideos, fonts, references, audio, brief },
    importedCount,
    skippedCount,
  };
}
