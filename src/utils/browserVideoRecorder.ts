import type { EditDecisionList, ExportSettings, ProjectAssets } from '../shared/types.ts';
import { resolveOutputDimensions } from '../worker/ffmpegCommand.ts';
import { renderFrameToCanvas } from './canvasCompositor.ts';

export interface SupportedVideoFormat {
  mimeType: string;
  extension: 'mp4' | 'webm';
}

export interface BrowserRecordingProgress {
  elapsedSec: number;
  totalSec: number;
  pct: number;
  mimeType: string;
  extension: 'mp4' | 'webm';
}

export interface BrowserRecordingResult {
  blob: Blob;
  objectUrl: string;
  mimeType: string;
  extension: 'mp4' | 'webm';
  filename: string;
  width: number;
  height: number;
  durationSec: number;
  hasAudio: boolean;
}

export function pickSupportedVideoFormat(): SupportedVideoFormat | null {
  if (typeof window === 'undefined' || typeof MediaRecorder === 'undefined') {
    return null;
  }
  const probeCanvas = document.createElement('canvas');
  if (typeof probeCanvas.captureStream !== 'function') {
    return null;
  }

  const candidates: SupportedVideoFormat[] = [
    { mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', extension: 'mp4' },
    { mimeType: 'video/mp4;codecs=avc1,mp4a.40.2', extension: 'mp4' },
    { mimeType: 'video/mp4;codecs=avc1', extension: 'mp4' },
    { mimeType: 'video/mp4', extension: 'mp4' },
    { mimeType: 'video/webm;codecs=vp9,opus', extension: 'webm' },
    { mimeType: 'video/webm;codecs=vp9', extension: 'webm' },
    { mimeType: 'video/webm;codecs=vp8,opus', extension: 'webm' },
    { mimeType: 'video/webm;codecs=vp8', extension: 'webm' },
    { mimeType: 'video/webm', extension: 'webm' },
  ];

  for (const candidate of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(candidate.mimeType)) {
        return candidate;
      }
    } catch {
      // Ignore browser-specific MIME probe exceptions
    }
  }
  return null;
}

function computeVideoBitsPerSecond(settings: ExportSettings): number {
  const crfFactor = Math.max(0.35, Math.min(1.6, (30 - settings.crf) / 8));
  const base =
    settings.resolution === '4k'
      ? 14_000_000
      : settings.resolution === '720p'
        ? 3_200_000
        : 6_500_000;
  return Math.round(base * crfFactor);
}

async function preloadFonts(edl: EditDecisionList): Promise<void> {
  if (!('fonts' in document)) return;
  const families = new Set<string>(['Vazirmatn', 'Plus Jakarta Sans', 'Noto Sans Arabic', 'IBM Plex Mono']);
  edl.motionLayers.forEach((layer) => families.add(layer.fontFamily));

  await Promise.allSettled(
    Array.from(families).flatMap((family) => [
      document.fonts.load(`400 32px "${family}"`),
      document.fonts.load(`700 48px "${family}"`),
    ])
  );
  await document.fonts.ready;
}

async function preloadImages(assets: ProjectAssets): Promise<{
  imageCache: Map<string, HTMLImageElement>;
  clipUrlsById: Map<string, string>;
}> {
  const imageCache = new Map<string, HTMLImageElement>();
  const clipUrlsById = new Map<string, string>();

  const jobs: Promise<void>[] = [];
  for (const clip of assets.rawVideos) {
    const url = clip.thumbnailUrl || clip.url;
    clipUrlsById.set(clip.id, url);
    if (!url || imageCache.has(url)) continue;

    jobs.push(
      new Promise<void>((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve();
        img.onerror = () => resolve();
        img.src = url;
        imageCache.set(url, img);
      })
    );
  }
  await Promise.all(jobs);
  return { imageCache, clipUrlsById };
}

interface PreparedAudioGraph {
  stream: MediaStream | null;
  start: () => void;
  stop: () => void;
}

async function prepareAudioGraph(
  assets: ProjectAssets,
  edl: EditDecisionList,
  includeAudio: boolean,
  onLog: (msg: string) => void
): Promise<PreparedAudioGraph> {
  const empty: PreparedAudioGraph = { stream: null, start: () => {}, stop: () => {} };
  if (!includeAudio) return empty;

  const track = assets.audio.find((a) => a.id === edl.audioMix.trackId) ?? assets.audio[0];
  if (!track || !track.url) {
    onLog('No playable audio file attached (recording video stream only).');
    return empty;
  }

  try {
    const AudioCtx = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) {
      onLog('Web Audio API unavailable — continuing with video-only recording.');
      return empty;
    }

    const res = await fetch(track.url);
    const arrBuf = await res.arrayBuffer();
    const audioCtx = new AudioCtx();
    const decoded = await audioCtx.decodeAudioData(arrBuf);
    const source = audioCtx.createBufferSource();
    source.buffer = decoded;

    const gainNode = audioCtx.createGain();
    const baseGain = Math.pow(10, edl.audioMix.masterGainDb / 20);
    gainNode.gain.setValueAtTime(Math.min(1, baseGain), audioCtx.currentTime);

    const dest = audioCtx.createMediaStreamDestination();
    source.connect(gainNode);
    gainNode.connect(dest);

    onLog(`Mixing audio track "${track.name}" via Web Audio API (${edl.audioMix.duckingWindows.length} ducking windows).`);

    return {
      stream: dest.stream,
      start: () => {
        const t0 = audioCtx.currentTime;
        gainNode.gain.setValueAtTime(Math.min(1, baseGain), t0);
        for (const win of edl.audioMix.duckingWindows) {
          const duckGain = Math.min(1, baseGain * Math.pow(10, win.gainDb / 20));
          gainNode.gain.linearRampToValueAtTime(duckGain, t0 + Math.max(0, win.startSec));
          gainNode.gain.setValueAtTime(duckGain, t0 + Math.max(win.startSec, win.endSec - 0.15));
          gainNode.gain.linearRampToValueAtTime(Math.min(1, baseGain), t0 + Math.max(0, win.endSec));
        }
        source.start(t0, 0, Math.min(decoded.duration, edl.totalDurationSec));
      },
      stop: () => {
        try {
          source.stop();
        } catch {
          // Already stopped
        }
        dest.stream.getTracks().forEach((t) => t.stop());
        void audioCtx.close().catch(() => {});
      },
    };
  } catch (err) {
    onLog(`Audio decode skipped (${err instanceof Error ? err.message : 'unsupported format'}). Recording video stream only.`);
    return empty;
  }
}

export interface StartBrowserRecordingOptions {
  assets: ProjectAssets;
  edl: EditDecisionList;
  settings: ExportSettings;
  onLog: (msg: string) => void;
  onProgress: (p: BrowserRecordingProgress) => void;
}

export interface BrowserRecordingHandle {
  promise: Promise<BrowserRecordingResult>;
  cancel: () => void;
}

export function startBrowserVideoRecording(
  options: StartBrowserRecordingOptions
): BrowserRecordingHandle {
  const { assets, edl, settings, onLog, onProgress } = options;
  let cancelled = false;
  let rafId = 0;
  let activeRecorder: MediaRecorder | null = null;
  let activeStream: MediaStream | null = null;
  let audioGraph: PreparedAudioGraph = { stream: null, start: () => {}, stop: () => {} };

  const cleanup = () => {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    audioGraph.stop();
    if (activeStream) {
      activeStream.getTracks().forEach((t) => t.stop());
      activeStream = null;
    }
  };

  const cancel = () => {
    cancelled = true;
    if (activeRecorder && activeRecorder.state !== 'inactive') {
      try {
        activeRecorder.stop();
      } catch {
        // Ignore stop race
      }
    }
    cleanup();
  };

  const promise = (async (): Promise<BrowserRecordingResult> => {
    const format = pickSupportedVideoFormat();
    if (!format) {
      throw new Error(
        'This browser does not support MediaRecorder with canvas.captureStream(). Use the Copy Command FFmpeg snippet below for H.264/AAC desktop or VPS encoding.'
      );
    }

    const { width, height } = resolveOutputDimensions(settings.resolution, settings.aspectRatio);
    const totalSec = Math.max(0.5, edl.totalDurationSec);

    onLog(`Selected MediaRecorder MIME: ${format.mimeType} (.${format.extension})`);
    onLog(`Preparing ${width}×${height} offscreen canvas @ ${settings.fps}fps (${totalSec.toFixed(1)}s timeline)`);

    await preloadFonts(edl);
    if (cancelled) throw new Error('CANCELLED');
    onLog('Fonts loaded for crisp RTL Kurdish/Arabic (Vazirmatn) and English shaping.');

    const { imageCache, clipUrlsById } = await preloadImages(assets);
    if (cancelled) throw new Error('CANCELLED');
    onLog(`Preloaded ${imageCache.size} visual plate${imageCache.size === 1 ? '' : 's'}.`);

    audioGraph = await prepareAudioGraph(assets, edl, settings.includeAudio, onLog);
    if (cancelled) {
      cleanup();
      throw new Error('CANCELLED');
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      cleanup();
      throw new Error('Could not initialize 2D canvas context for frame compositing.');
    }

    // Draw initial frame before starting MediaRecorder so frame 0 is crisp
    renderFrameToCanvas(ctx, width, height, edl, 0, imageCache, clipUrlsById, {
      applyColorGrade: settings.applyColorGrade,
      burnInMotion: settings.burnInMotion,
    });

    const canvasStream = canvas.captureStream(settings.fps);
    const combinedTracks = [...canvasStream.getVideoTracks()];
    const hasAudio = Boolean(audioGraph.stream && audioGraph.stream.getAudioTracks().length > 0);
    if (hasAudio && audioGraph.stream) {
      combinedTracks.push(...audioGraph.stream.getAudioTracks());
    }
    activeStream = new MediaStream(combinedTracks);

    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(activeStream, {
        mimeType: format.mimeType,
        videoBitsPerSecond: computeVideoBitsPerSecond(settings),
      });
    } catch {
      recorder = new MediaRecorder(activeStream);
    }
    activeRecorder = recorder;

    const chunks: Blob[] = [];
    const effectiveMime = recorder.mimeType || format.mimeType;
    const effectiveExtension: 'mp4' | 'webm' = effectiveMime.toLowerCase().includes('mp4') ? 'mp4' : 'webm';

    const recordedBlobPromise = new Promise<Blob>((resolve, reject) => {
      recorder.ondataavailable = (evt) => {
        if (evt.data && evt.data.size > 0) {
          chunks.push(evt.data);
        }
      };
      recorder.onerror = () => {
        reject(new Error('MediaRecorder encountered an encoding error. Use the FFmpeg command below instead.'));
      };
      recorder.onstop = () => {
        if (cancelled) {
          reject(new Error('CANCELLED'));
          return;
        }
        const blob = new Blob(chunks, { type: effectiveMime });
        if (blob.size === 0) {
          reject(new Error('Recorded video was empty. Try a lower resolution (720p/1080p) or use FFmpeg.'));
          return;
        }
        resolve(blob);
      };
    });

    recorder.start(250);
    audioGraph.start();
    onLog(`Recording started — capturing frames in real time (${totalSec.toFixed(1)}s)...`);

    // Drive timeline deterministically with requestAnimationFrame delta time
    await new Promise<void>((resolve) => {
      let elapsedSec = 0;
      let lastNow = performance.now();

      const step = (now: number) => {
        if (cancelled) {
          resolve();
          return;
        }
        const rawDt = (now - lastNow) / 1000;
        const dt = Math.min(0.1, Math.max(0, rawDt));
        lastNow = now;
        elapsedSec = Math.min(totalSec, elapsedSec + dt);

        renderFrameToCanvas(ctx, width, height, edl, elapsedSec, imageCache, clipUrlsById, {
          applyColorGrade: settings.applyColorGrade,
          burnInMotion: settings.burnInMotion,
        });

        onProgress({
          elapsedSec,
          totalSec,
          pct: Math.min(99, Math.round((elapsedSec / totalSec) * 100)),
          mimeType: effectiveMime,
          extension: effectiveExtension,
        });

        if (elapsedSec >= totalSec) {
          resolve();
          return;
        }
        rafId = requestAnimationFrame(step);
      };

      rafId = requestAnimationFrame(step);
    });

    if (!cancelled && recorder.state !== 'inactive') {
      recorder.stop();
    }

    const blob = await recordedBlobPromise;
    cleanup();

    const safeProject = assets.projectName.replace(/[^a-zA-Z0-9_-]/g, '_') || 'kadr_export';
    const filename = `${safeProject}_${settings.resolution}_${settings.aspectRatio.replace(':', 'x')}.${effectiveExtension}`;
    const objectUrl = URL.createObjectURL(blob);

    return {
      blob,
      objectUrl,
      mimeType: effectiveMime,
      extension: effectiveExtension,
      filename,
      width,
      height,
      durationSec: totalSec,
      hasAudio,
    };
  })();

  return { promise, cancel };
}
