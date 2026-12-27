import { Check, Copy, Download, Film, Terminal, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  EditDecisionList,
  ExportJobStatus,
  ExportSettings,
  ProjectAssets,
  SystemCapabilities,
} from '../shared/types.ts';
import { formatBytes } from '../data/sampleProject.ts';
import {
  pickSupportedVideoFormat,
  startBrowserVideoRecording,
  type BrowserRecordingHandle,
} from '../utils/browserVideoRecorder.ts';
import { renderFrameToCanvas, renderMotionOverlayPng, type CropRect } from '../utils/canvasCompositor.ts';
import { safeFetchJson } from '../utils/safeFetchJson.ts';
import { buildFfmpegCommandPreview, resolveOutputDimensions } from '../worker/ffmpegCommand.ts';

interface ExportViewProps {
  assets: ProjectAssets;
  edl: EditDecisionList;
  capabilities: SystemCapabilities | null;
}

export function ExportView({ assets, edl, capabilities }: ExportViewProps) {
  const [settings, setSettings] = useState<ExportSettings>({
    mode: capabilities?.ffmpegAvailable ? 'ffmpeg-server' : 'browser-simulated',
    resolution: '1080p',
    aspectRatio: edl.aspectRatio,
    fps: edl.fps === 30 ? 30 : edl.fps === 25 ? 25 : 24,
    codec: 'h264',
    crf: 22,
    burnInMotion: true,
    applyColorGrade: true,
    includeAudio: true,
  });

  const [job, setJob] = useState<ExportJobStatus | null>(null);
  const [downloadFilename, setDownloadFilename] = useState<string>('kadr_export.mp4');
  const [recordingExt, setRecordingExt] = useState<'mp4' | 'webm' | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);

  const recordingHandleRef = useRef<BrowserRecordingHandle | null>(null);
  const monitorCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const monitorImagesRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const videoBlobUrlRef = useRef<string | null>(null);
  const [monitorTick, setMonitorTick] = useState(0);

  const supportedFormat = useMemo(() => pickSupportedVideoFormat(), []);

  const monitorClipUrlsById = useMemo(() => {
    const map = new Map<string, string>();
    assets.rawVideos.forEach((v) => map.set(v.id, v.thumbnailUrl || v.url));
    return map;
  }, [assets.rawVideos]);

  const monitorCropRectsById = useMemo(() => {
    const map = new Map<string, CropRect>();
    assets.rawVideos.forEach((v) => {
      if (v.cropRect) map.set(v.id, v.cropRect);
    });
    return map;
  }, [assets.rawVideos]);

  // Preload clip stills and Vazirmatn RTL fonts for the Export monitor poster frame
  useEffect(() => {
    let active = true;
    monitorClipUrlsById.forEach((url) => {
      if (!url || monitorImagesRef.current.has(url)) return;
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        if (active) setMonitorTick((t) => t + 1);
      };
      img.src = url;
      monitorImagesRef.current.set(url, img);
    });

    if (typeof document !== 'undefined' && 'fonts' in document) {
      const families = new Set<string>(['Vazirmatn', 'Plus Jakarta Sans', 'Noto Sans Arabic', 'IBM Plex Mono']);
      edl.motionLayers.forEach((l) => {
        if (l.fontFamily) families.add(l.fontFamily);
      });
      Promise.allSettled(
        Array.from(families).flatMap((family) => [
          document.fonts.load(`400 32px "${family}"`),
          document.fonts.load(`700 48px "${family}"`),
        ])
      ).then(() => {
        document.fonts.ready.then(() => {
          if (active) setMonitorTick((t) => t + 1);
        });
      });
    }

    return () => {
      active = false;
    };
  }, [monitorClipUrlsById, edl.motionLayers]);

  const outDims = resolveOutputDimensions(settings.resolution, settings.aspectRatio);
  const isBrowserRecording = job?.status === 'running' && job.mode === 'browser-simulated';
  const posterTime = useMemo(() => {
    const firstWord = edl.motionLayers[0]?.words?.[0];
    if (firstWord) return firstWord.startSec + 0.25;
    return Math.min(1.35, Math.max(0, edl.totalDurationSec - 0.1));
  }, [edl.motionLayers, edl.totalDurationSec]);

  // Render real poster frame while idle
  useEffect(() => {
    if (isBrowserRecording) return;
    const canvas = monitorCanvasRef.current;
    if (!canvas) return;
    const previewDims =
      settings.aspectRatio === '9:16'
        ? { width: 540, height: 960 }
        : settings.aspectRatio === '1:1'
          ? { width: 720, height: 720 }
          : { width: 960, height: 540 };
    if (canvas.width !== previewDims.width) canvas.width = previewDims.width;
    if (canvas.height !== previewDims.height) canvas.height = previewDims.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    renderFrameToCanvas(
      ctx,
      previewDims.width,
      previewDims.height,
      edl,
      posterTime,
      monitorImagesRef.current,
      monitorClipUrlsById,
      {
        applyColorGrade: settings.applyColorGrade,
        burnInMotion: settings.burnInMotion,
        clipCropRectsById: monitorCropRectsById,
      }
    );
  }, [
    isBrowserRecording,
    edl,
    posterTime,
    settings.aspectRatio,
    settings.applyColorGrade,
    settings.burnInMotion,
    monitorClipUrlsById,
    monitorCropRectsById,
    monitorTick,
  ]);

  const cancelActiveRecording = useCallback(() => {
    if (recordingHandleRef.current) {
      recordingHandleRef.current.cancel();
      recordingHandleRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      cancelActiveRecording();
      if (videoBlobUrlRef.current) {
        URL.revokeObjectURL(videoBlobUrlRef.current);
      }
    };
  }, [cancelActiveRecording]);

  // Sync mode when capability probe arrives
  useEffect(() => {
    if (capabilities && !capabilities.ffmpegAvailable) {
      setSettings((s) => ({ ...s, mode: 'browser-simulated' }));
    } else if (capabilities?.ffmpegAvailable) {
      setSettings((s) => ({ ...s, mode: 'ffmpeg-server' }));
    }
  }, [capabilities]);

  // Poll running server FFmpeg export job (never poll browser-recorded jobs)
  useEffect(() => {
    if (
      !job ||
      job.mode !== 'ffmpeg-server' ||
      job.status === 'completed' ||
      job.status === 'failed'
    ) {
      return;
    }
    const interval = window.setInterval(async () => {
      try {
        const result = await safeFetchJson<ExportJobStatus>(`/api/export/${job.jobId}`);
        if (result.ok && result.data) {
          setJob(result.data);
          return;
        }
        if (!result.isJson || result.status === 404) {
          setJob((prev) =>
            prev
              ? {
                  ...prev,
                  status: 'failed',
                  phase: 'Server worker disconnected',
                  error: 'Backend export status endpoint is unavailable on this host.',
                }
              : prev
          );
        }
      } catch {
        // Keep polling on transient network blip
      }
    }, 600);
    return () => window.clearInterval(interval);
  }, [job]);

  const previewCmd = useMemo(() => {
    const inputFiles = edl.shots.map((shot) => {
      const clip = assets.rawVideos.find((v) => v.id === shot.clipId);
      return clip?.relativePath ?? `raw_videos/${shot.clipId}.mp4`;
    });
    return buildFfmpegCommandPreview(edl, settings, { inputFiles });
  }, [edl, settings, assets.rawVideos]);

  const triggerDownload = (url: string, filename: string) => {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const runBrowserVideoExport = useCallback(
    async (fallbackReason?: string) => {
      cancelActiveRecording();
      if (videoBlobUrlRef.current) {
        URL.revokeObjectURL(videoBlobUrlRef.current);
        videoBlobUrlRef.current = null;
      }

      const jobId = `rec_${Date.now().toString(36)}`;
      const nowStamp = () => new Date().toISOString().slice(11, 19);
      const initialLogs: string[] = [];
      if (fallbackReason) initialLogs.push(`[${nowStamp()}] ${fallbackReason}`);

      setRecordingExt(null);
      setJob({
        jobId,
        status: 'running',
        mode: 'browser-simulated',
        progress: 0,
        phase: `Preparing canvas recorder (0.0s / ${edl.totalDurationSec.toFixed(1)}s)`,
        logs: initialLogs,
        filterComplex: previewCmd.filterComplex,
        durationSec: edl.totalDurationSec,
        startedAt: new Date().toISOString(),
      });

      const appendLog = (msg: string) => {
        setJob((prev) =>
          prev && prev.jobId === jobId
            ? { ...prev, logs: [...prev.logs, `[${nowStamp()}] ${msg}`] }
            : prev
        );
      };

      const handle = startBrowserVideoRecording({
        assets,
        edl,
        settings,
        targetCanvas: monitorCanvasRef.current ?? undefined,
        onLog: appendLog,
        onProgress: ({ elapsedSec, totalSec, pct, extension }) => {
          setRecordingExt(extension);
          setJob((prev) =>
            prev && prev.jobId === jobId
              ? {
                  ...prev,
                  progress: pct,
                  phase: `Recording ${extension.toUpperCase()} (${elapsedSec.toFixed(1)}s / ${totalSec.toFixed(1)}s)`,
                }
              : prev
          );
        },
      });
      recordingHandleRef.current = handle;

      try {
        const result = await handle.promise;
        recordingHandleRef.current = null;
        videoBlobUrlRef.current = result.objectUrl;
        setDownloadFilename(result.filename);
        setRecordingExt(result.extension);

        setJob((prev) =>
          prev && prev.jobId === jobId
            ? {
                ...prev,
                status: 'completed',
                progress: 100,
                phase: `Recorded ${result.filename} (${result.width}×${result.height}, ${result.durationSec.toFixed(1)}s)`,
                outputUrl: result.objectUrl,
                outputSizeBytes: result.blob.size,
                completedAt: new Date().toISOString(),
                logs: [
                  ...prev.logs,
                  `[${nowStamp()}] Finalized ${result.mimeType} (${(result.blob.size / 1_000_000).toFixed(2)} MB)${result.hasAudio ? ' with Web Audio mix' : ''}. Triggering download.`,
                ],
              }
            : prev
        );

        triggerDownload(result.objectUrl, result.filename);
      } catch (err) {
        recordingHandleRef.current = null;
        const msg = err instanceof Error ? err.message : 'Browser recording failed.';
        if (msg === 'CANCELLED') {
          setJob((prev) =>
            prev && prev.jobId === jobId
              ? {
                  ...prev,
                  status: 'failed',
                  progress: 0,
                  phase: 'Recording cancelled',
                  logs: [...prev.logs, `[${nowStamp()}] Recording cancelled by user.`],
                }
              : prev
          );
          return;
        }
        setError(msg);
        setJob((prev) =>
          prev && prev.jobId === jobId
            ? {
                ...prev,
                status: 'failed',
                progress: 0,
                phase: 'Browser recording unavailable',
                error: msg,
                logs: [...prev.logs, `[${nowStamp()}] ERROR: ${msg}`],
              }
            : prev
        );
      }
    },
    [assets, cancelActiveRecording, edl, previewCmd.filterComplex, settings]
  );

  function handleCancelClick() {
    cancelActiveRecording();
  }

  async function handleStartExport() {
    cancelActiveRecording();
    setSubmitting(true);
    setError(null);
    setJob(null);

    if (settings.mode === 'browser-simulated') {
      setSubmitting(false);
      await runBrowserVideoExport();
      return;
    }

    try {
      const dims = resolveOutputDimensions(settings.resolution, settings.aspectRatio);

      // Rasterize every RTL/LTR motion layer on browser canvas so HarfBuzz/Pango ligatures
      // and custom uploaded fonts render with zero shaping bugs inside the FFmpeg MP4.
      // For word-by-word karaoke captions, rasterize one transparent overlay per spoken word.
      const motionOverlays = settings.burnInMotion
        ? edl.motionLayers.flatMap((layer) => {
            if (layer.words && layer.words.length > 0) {
              return layer.words.map((word, idx) => ({
                layerId: `${layer.id}_w${idx}`,
                startSec: word.startSec,
                durationSec: Math.max(0.1, word.endSec - word.startSec),
                pngDataUrl: renderMotionOverlayPng(layer, dims.width, dims.height, word.startSec + 0.05),
              }));
            }
            return [
              {
                layerId: layer.id,
                startSec: layer.startSec,
                durationSec: layer.durationSec,
                pngDataUrl: renderMotionOverlayPng(layer, dims.width, dims.height),
              },
            ];
          })
        : [];

      const shotSources = edl.shots.map((shot) => {
        const clip = assets.rawVideos.find((v) => v.id === shot.clipId);
        const isRealVideo =
          clip && !clip.isImageProxy && Boolean(clip.url) && /\.(mp4|webm|mov)(\?|$)/i.test(clip.url || clip.name);
        return {
          shotId: shot.id,
          url: isRealVideo ? clip.url : clip?.thumbnailUrl || clip?.url || '',
          label: clip?.name || `${shot.clipId}.mp4`,
          isRealVideo: Boolean(isRealVideo),
          sourceInSec: shot.sourceInSec,
          hasAudio: Boolean(clip?.hasAudio),
          cropRect: clip?.cropRect,
        };
      });

      const result = await safeFetchJson<ExportJobStatus>('/api/export/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          edl,
          settings,
          shotSources,
          motionOverlays,
        }),
      });

      if (!result.isJson || result.status === 404 || result.status === 501 || result.status === 503) {
        setSubmitting(false);
        await runBrowserVideoExport(
          `Server FFmpeg worker unavailable on this host (${result.status || 'offline'}). Switching to real browser canvas recorder.`
        );
        return;
      }

      if (!result.ok || !result.data) {
        throw new Error(result.error || 'Export request failed.');
      }

      setDownloadFilename(`kadr_${settings.resolution}_${settings.aspectRatio.replace(':', 'x')}.mp4`);
      setRecordingExt('mp4');
      setJob(result.data);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Server worker unreachable.';
      setSubmitting(false);
      await runBrowserVideoExport(`Could not reach FFmpeg worker (${message}). Switching to real browser canvas recorder.`);
      return;
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCopyCommand() {
    try {
      await navigator.clipboard.writeText(previewCmd.command);
      setCopiedCmd(true);
      window.setTimeout(() => setCopiedCmd(false), 1600);
    } catch {
      // Ignore
    }
  }

  return (
    <div className="max-w-[1440px] mx-auto px-6 py-7 space-y-8">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 pb-5 border-b border-[#232832]">
        <div className="space-y-1.5 max-w-2xl">
          <h1 className="text-2xl font-semibold tracking-tight text-[#F0F2F5] text-balance">
            MP4 Export Pipeline
          </h1>
          <p className="text-sm text-[#8C96A6]">
            Separates client-side canvas preview from server-side FFmpeg encoding. Motion layers with Kurdish/Arabic RTL text are rasterized to transparent PNGs before FFmpeg composites the H.264/AAC stream.
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs font-mono text-[#9AA4B4]">
          <span>FFmpeg:</span>
          <span className={capabilities?.ffmpegAvailable ? 'text-[#E5A43B]' : 'text-[#8C96A6]'}>
            {capabilities?.ffmpegAvailable ? `Available (${capabilities.ffmpegVersion})` : 'Not detected'}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Render Settings Column */}
        <section className="lg:col-span-5 space-y-5 bg-[#15181E] border border-[#232832] rounded-lg p-5">
          <h2 className="text-sm font-semibold text-[#F0F2F5]">Render Architecture &amp; Presets</h2>

          {/* Real Worker vs Browser Fallback Mode Switch */}
          <div className="space-y-2">
            <label className="text-[11px] text-[#8C96A6] block">Execution Target</label>
            <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#0E1115] border border-[#232832] rounded-lg">
              <button
                type="button"
                onClick={() => setSettings({ ...settings, mode: 'ffmpeg-server' })}
                className={`py-2 px-3 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  settings.mode === 'ffmpeg-server'
                    ? 'bg-[#232832] text-[#F0F2F5]'
                    : 'text-[#8C96A6] hover:text-[#D5DBE5]'
                }`}
              >
                FFmpeg Worker
              </button>
              <button
                type="button"
                onClick={() => setSettings({ ...settings, mode: 'browser-simulated' })}
                className={`py-2 px-3 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  settings.mode === 'browser-simulated'
                    ? 'bg-[#232832] text-[#F0F2F5]'
                    : 'text-[#8C96A6] hover:text-[#D5DBE5]'
                }`}
              >
                Browser Recorder
              </button>
            </div>
            <p className="text-[11px] text-[#7C8698]">
              {settings.mode === 'ffmpeg-server'
                ? 'Spawns the Node.js FFmpeg worker to encode a downloadable H.264/AAC .mp4.'
                : supportedFormat
                  ? `Records real frames via HTML5 Canvas + MediaRecorder (${supportedFormat.extension.toUpperCase()}) directly in your browser.`
                  : 'MediaRecorder is unavailable in this browser — use Copy Command below for FFmpeg H.264 export.'}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3.5">
            <div className="space-y-1.5">
              <label className="text-[11px] text-[#8C96A6]">Resolution</label>
              <select
                value={settings.resolution}
                onChange={(e) =>
                  setSettings({ ...settings, resolution: e.target.value as ExportSettings['resolution'] })
                }
                className="w-full px-2.5 py-2 text-xs bg-[#0E1115] border border-[#282E3A] rounded text-[#F0F2F5]"
              >
                <option value="720p">720p HD (Fast)</option>
                <option value="1080p">1080p Full HD</option>
                <option value="4k">4K UHD (2160p)</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] text-[#8C96A6]">Aspect Ratio</label>
              <select
                value={settings.aspectRatio}
                onChange={(e) =>
                  setSettings({ ...settings, aspectRatio: e.target.value as ExportSettings['aspectRatio'] })
                }
                className="w-full px-2.5 py-2 text-xs bg-[#0E1115] border border-[#282E3A] rounded text-[#F0F2F5]"
              >
                <option value="16:9">16:9 Landscape</option>
                <option value="9:16">9:16 Vertical</option>
                <option value="1:1">1:1 Square</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] text-[#8C96A6]">Frame Rate</label>
              <select
                value={settings.fps}
                onChange={(e) =>
                  setSettings({ ...settings, fps: Number(e.target.value) as ExportSettings['fps'] })
                }
                className="w-full px-2.5 py-2 text-xs bg-[#0E1115] border border-[#282E3A] rounded text-[#F0F2F5]"
              >
                <option value={24}>24 fps (Cinema)</option>
                <option value={25}>25 fps (PAL)</option>
                <option value={30}>30 fps (Web)</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] text-[#8C96A6]">Codec</label>
              <select
                value={settings.codec}
                onChange={(e) =>
                  setSettings({ ...settings, codec: e.target.value as ExportSettings['codec'] })
                }
                className="w-full px-2.5 py-2 text-xs bg-[#0E1115] border border-[#282E3A] rounded text-[#F0F2F5]"
              >
                <option value="h264">H.264 (libx264)</option>
                <option value="h265">H.265 (libx265)</option>
              </select>
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[#8C96A6]">Quality (CRF — lower is sharper)</span>
              <span className="font-mono text-[#E5E9F0] tabular-nums">{settings.crf}</span>
            </div>
            <input
              type="range"
              min={18}
              max={28}
              step={1}
              value={settings.crf}
              onChange={(e) => setSettings({ ...settings, crf: Number(e.target.value) })}
              className="w-full h-1.5 bg-[#232832] rounded cursor-pointer"
            />
          </div>

          <div className="space-y-2.5 pt-2 border-t border-[#232832] text-xs text-[#C2C9D6]">
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.burnInMotion}
                onChange={(e) => setSettings({ ...settings, burnInMotion: e.target.checked })}
                className="accent-[#E5A43B]"
              />
              Composite RTL/LTR motion overlays ({edl.motionLayers.length} layers)
            </label>
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.applyColorGrade}
                onChange={(e) => setSettings({ ...settings, applyColorGrade: e.target.checked })}
                className="accent-[#E5A43B]"
              />
              Apply color nodes (eq, colorbalance, grain, vignette)
            </label>
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.includeAudio}
                onChange={(e) => setSettings({ ...settings, includeAudio: e.target.checked })}
                className="accent-[#E5A43B]"
              />
              Mux stereo AAC audio bed (48 kHz)
            </label>
          </div>

          <div className="flex items-center justify-between pt-3 border-t border-[#232832] text-[11px] font-mono text-[#8C96A6] tabular-nums">
            <span>
              {outDims.width} × {outDims.height} px
            </span>
            <span>{edl.totalDurationSec.toFixed(1)}s duration</span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={submitting || job?.status === 'running'}
              onClick={handleStartExport}
              className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-[#111317] bg-[#E5A43B] hover:bg-[#EEB454] rounded-md transition-colors cursor-pointer disabled:opacity-50"
            >
              <Film className="w-4 h-4" />
              {submitting || job?.status === 'running'
                ? 'Recording...'
                : settings.mode === 'ffmpeg-server'
                  ? 'Render Downloadable MP4'
                  : `Record & Download ${supportedFormat ? supportedFormat.extension.toUpperCase() : 'Video'}`}
            </button>
            {job?.status === 'running' && job.mode === 'browser-simulated' && (
              <button
                type="button"
                onClick={handleCancelClick}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 text-xs font-medium text-[#F0F2F5] bg-[#222833] hover:bg-[#2C3442] border border-[#343C4B] rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <X className="w-3.5 h-3.5" />
                Cancel
              </button>
            )}
          </div>

          {error && (
            <p className="text-xs text-[#F2B8B5] leading-relaxed">{error}</p>
          )}
        </section>

        {/* Progress, Logs & Filter Graph Inspector */}
        <section className="lg:col-span-7 space-y-6">
          {/* Active Job Card */}
          <div className="p-5 bg-[#15181E] border border-[#232832] rounded-lg space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <h2 className="text-sm font-semibold text-[#F0F2F5]">Render Job Output</h2>
                <p className="text-xs text-[#8C96A6]">
                  {job ? job.phase : 'Ready to compile EDL into an H.264/AAC MP4 master or recorded browser video.'}
                </p>
              </div>
              {job && (
                <span className="text-xs font-mono text-[#E5A43B] tabular-nums">
                  {job.progress}% · {job.status}
                </span>
              )}
            </div>

            <div className="bg-[#0B0D11] border border-[#232832] rounded-md overflow-hidden flex items-center justify-center p-2">
              <div
                className="relative w-full overflow-hidden rounded-sm bg-black"
                style={{
                  aspectRatio:
                    settings.aspectRatio === '9:16'
                      ? '9 / 16'
                      : settings.aspectRatio === '1:1'
                        ? '1 / 1'
                        : '16 / 9',
                  maxHeight: settings.aspectRatio === '9:16' ? '340px' : '280px',
                }}
              >
                <canvas
                  ref={monitorCanvasRef}
                  className="w-full h-full object-contain block"
                />
                <div className="absolute top-2 left-2 px-2 py-0.5 rounded bg-black/65 text-[10px] font-mono text-[#E5E9F0] tabular-nums pointer-events-none">
                  {isBrowserRecording
                    ? `REC · ${job.phase.match(/\(([^)]+)\)/)?.[1] ?? ''}`
                    : `POSTER · ${settings.aspectRatio} · ${posterTime.toFixed(2)}s`}
                </div>
              </div>
            </div>

            <div className="h-2 bg-[#0D0F13] rounded-full overflow-hidden">
              <div
                className="h-full bg-[#E5A43B] transition-[width] duration-150"
                style={{ width: `${job?.progress ?? 0}%` }}
              />
            </div>

            {job?.outputUrl && job.status === 'completed' && (
              <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 bg-[#1B221D] border border-[#2D4434] rounded-md">
                <div className="text-xs text-[#D5E6DA] tabular-nums">
                  {job.mode === 'browser-simulated'
                    ? `Recorded ${(recordingExt ?? 'webm').toUpperCase()} video ready`
                    : 'Master encoded successfully'}
                  {job.outputSizeBytes ? ` · ${formatBytes(job.outputSizeBytes)}` : ''}
                </div>
                <a
                  href={job.outputUrl}
                  download={downloadFilename}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-[#111317] bg-[#E5A43B] hover:bg-[#EEB454] rounded transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download {(recordingExt ?? 'mp4').toUpperCase()}
                </a>
              </div>
            )}

            <div className="bg-[#0C0E12] border border-[#232832] rounded-md p-3 h-44 overflow-y-auto font-mono text-[11px] leading-relaxed text-[#9AA4B4]">
              {job?.logs?.length ? (
                job.logs.map((line, i) => <div key={i}>{line}</div>)
              ) : (
                <div className="text-[#5F6878]">Worker logs will stream here when a render job starts.</div>
              )}
            </div>
          </div>

          {/* Generated FFmpeg filter_complex Command */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#C2C9D6]">
                <Terminal className="w-3.5 h-3.5 text-[#E5A43B]" />
                Generated FFmpeg filter_complex Graph
              </div>
              <button
                type="button"
                onClick={handleCopyCommand}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium text-[#C2C9D6] bg-[#1A1E25] hover:bg-[#232832] border border-[#2B313C] rounded cursor-pointer"
              >
                {copiedCmd ? <Check className="w-3 h-3 text-[#E5A43B]" /> : <Copy className="w-3 h-3" />}
                {copiedCmd ? 'Copied' : 'Copy Command'}
              </button>
            </div>
            <pre className="p-4 bg-[#0C0E12] border border-[#232832] rounded-lg text-[11px] font-mono leading-relaxed text-[#B6C0CF] overflow-x-auto max-h-64">
              {previewCmd.command}
            </pre>
          </div>
        </section>
      </div>
    </div>
  );
}
