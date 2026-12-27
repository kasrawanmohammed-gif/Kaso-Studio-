import { Check, Copy, Download, Film, Terminal } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  EditDecisionList,
  ExportJobStatus,
  ExportSettings,
  ProjectAssets,
  SystemCapabilities,
} from '../shared/types.ts';
import { formatBytes } from '../data/sampleProject.ts';
import { renderMotionOverlayPng } from '../utils/canvasCompositor.ts';
import { safeFetchJson } from '../utils/safeFetchJson.ts';
import { buildFfmpegCommandPreview, resolveOutputDimensions } from '../worker/ffmpegCommand.ts';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildStandalonePreviewHtml(
  edl: EditDecisionList,
  settings: ExportSettings,
  command: string
): string {
  const dims = resolveOutputDimensions(settings.resolution, settings.aspectRatio);
  const shotRows = edl.shots
    .map(
      (s) =>
        `<tr><td>${s.index + 1}</td><td>${escapeHtml(s.label)}</td><td>${s.timelineStartSec.toFixed(1)}s</td><td>${s.durationSec.toFixed(1)}s</td><td>${escapeHtml(s.transitionIn)}</td></tr>`
    )
    .join('');
  const layerRows = edl.motionLayers
    .map(
      (l) =>
        `<tr><td dir="${l.direction === 'rtl' ? 'rtl' : 'ltr'}">${escapeHtml(l.text)}</td><td>${l.direction.toUpperCase()}</td><td>${escapeHtml(l.fontFamily)}</td><td>${l.startSec.toFixed(1)}s – ${(l.startSec + l.durationSec).toFixed(1)}s</td></tr>`
    )
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(edl.projectTitle)} — Kadr Studio Export Preview</title>
<style>
  body{margin:0;padding:32px;background:#0e1013;color:#f0f2f5;font-family:system-ui,-apple-system,sans-serif;line-height:1.5}
  .wrap{max-width:920px;margin:0 auto}
  h1{font-size:24px;margin:0 0 6px}
  .meta{color:#8c96a6;font-size:13px;font-family:ui-monospace,monospace;margin-bottom:24px}
  h2{font-size:15px;margin:24px 0 8px;color:#e5a43b}
  table{width:100%;border-collapse:collapse;background:#15181e;border:1px solid #232832;font-size:13px}
  th,td{padding:10px 12px;border-bottom:1px solid #232832;text-align:left}
  th{color:#8c96a6;font-weight:500}
  pre{background:#0c0e12;border:1px solid #232832;padding:14px;border-radius:8px;overflow:auto;font-size:12px;color:#cbd5e1}
</style>
</head>
<body>
<div class="wrap">
  <h1>${escapeHtml(edl.projectTitle)}</h1>
  <div class="meta">${dims.width}x${dims.height} · ${settings.aspectRatio} · ${settings.fps}fps · ${settings.codec.toUpperCase()} · CRF ${settings.crf} · ${edl.totalDurationSec.toFixed(1)}s</div>
  <p>${escapeHtml(edl.summary)}</p>
  <h2>Shot Sequence (${edl.shots.length})</h2>
  <table><thead><tr><th>#</th><th>Label</th><th>Start</th><th>Duration</th><th>Transition</th></tr></thead><tbody>${shotRows}</tbody></table>
  <h2>Motion &amp; RTL Typography Layers (${edl.motionLayers.length})</h2>
  <table><thead><tr><th>Text</th><th>Direction</th><th>Font</th><th>Window</th></tr></thead><tbody>${layerRows}</tbody></table>
  <h2>FFmpeg filter_complex Command</h2>
  <pre>${escapeHtml(command)}</pre>
</div>
</body>
</html>`;
}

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
    fps: 24,
    codec: 'h264',
    crf: 22,
    burnInMotion: true,
    applyColorGrade: true,
    includeAudio: true,
  });

  const [job, setJob] = useState<ExportJobStatus | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);

  const simTimersRef = useRef<number[]>([]);
  const previewBlobUrlRef = useRef<string | null>(null);

  const clearSimulation = useCallback(() => {
    simTimersRef.current.forEach((id) => window.clearTimeout(id));
    simTimersRef.current = [];
  }, []);

  useEffect(() => {
    return () => {
      clearSimulation();
      if (previewBlobUrlRef.current) {
        URL.revokeObjectURL(previewBlobUrlRef.current);
      }
    };
  }, [clearSimulation]);

  // Sync mode when capability probe arrives
  useEffect(() => {
    if (capabilities && !capabilities.ffmpegAvailable) {
      setSettings((s) => ({ ...s, mode: 'browser-simulated' }));
    } else if (capabilities?.ffmpegAvailable) {
      setSettings((s) => ({ ...s, mode: 'ffmpeg-server' }));
    }
  }, [capabilities]);

  // Poll running server FFmpeg export job (never poll simulated client-side jobs)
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

  const runLocalSimulation = useCallback(
    (fallbackReason?: string) => {
      clearSimulation();
      if (previewBlobUrlRef.current) {
        URL.revokeObjectURL(previewBlobUrlRef.current);
        previewBlobUrlRef.current = null;
      }

      const jobId = `sim_${Date.now().toString(36)}`;
      const nowStamp = () => new Date().toISOString().slice(11, 19);
      const dims = resolveOutputDimensions(settings.resolution, settings.aspectRatio);
      const initialLogs = [
        `[${nowStamp()}] ${
          fallbackReason
            ? fallbackReason
            : 'Running client-side simulated export in memory (no backend required).'
        }`,
        `[${nowStamp()}] Target: ${settings.resolution} (${dims.width}x${dims.height}) · ${settings.aspectRatio} @ ${settings.fps}fps · ${settings.codec.toUpperCase()} CRF ${settings.crf}`,
        `[${nowStamp()}] Queued ${edl.shots.length} shots, ${settings.burnInMotion ? edl.motionLayers.length : 0} motion layers, ${settings.applyColorGrade ? edl.colorNodes.length : 0} color nodes.`,
      ];

      setJob({
        jobId,
        status: 'running',
        mode: 'browser-simulated',
        progress: 6,
        phase: 'Initializing browser simulation',
        logs: initialLogs,
        filterComplex: previewCmd.filterComplex,
        durationSec: edl.totalDurationSec,
        startedAt: new Date().toISOString(),
      });

      const htmlContent = buildStandalonePreviewHtml(edl, settings, previewCmd.command);
      const previewBlob = new Blob([htmlContent], { type: 'text/html;charset=utf-8' });
      const previewUrl = URL.createObjectURL(previewBlob);
      previewBlobUrlRef.current = previewUrl;

      const stages: Array<{ ms: number; pct: number; phase: string; log: string }> = [
        {
          ms: 380,
          pct: 22,
          phase: 'Validating EDL & trim points',
          log: `Verified ${edl.shots.length} contiguous shots totaling ${edl.totalDurationSec.toFixed(1)}s and ${edl.beatMarkers.length} beat markers.`,
        },
        {
          ms: 860,
          pct: 48,
          phase: settings.burnInMotion ? 'Simulating RTL/LTR overlay pass' : 'Skipping motion overlays',
          log: settings.burnInMotion
            ? `Prepared ${edl.motionLayers.length} shaped motion overlays (${edl.motionLayers.filter((l) => l.direction === 'rtl').length} RTL).`
            : 'Burn-in motion graphics unchecked; clean plate output only.',
        },
        {
          ms: 1420,
          pct: 74,
          phase: settings.applyColorGrade ? 'Compiling color & finishing nodes' : 'Bypassing color grade',
          log: settings.applyColorGrade
            ? `Built eq/colorbalance/grain/vignette chain for ${edl.colorNodes.length} DaVinci-style nodes.`
            : 'Color grade nodes bypassed.',
        },
        {
          ms: 1960,
          pct: 92,
          phase: settings.includeAudio ? 'Simulating 48 kHz AAC audio mux' : 'Outputting video-only stream',
          log: settings.includeAudio
            ? `Mapped ${edl.audioMix.duckingWindows.length} audio ducking windows with faststart moov atom.`
            : 'Audio track muted per export preset.',
        },
        {
          ms: 2380,
          pct: 100,
          phase: 'Simulation complete (HTML preview ready)',
          log: 'Generated standalone HTML export preview. Run locally with Node.js + FFmpeg to encode a binary .mp4.',
        },
      ];

      stages.forEach((stage) => {
        const timerId = window.setTimeout(() => {
          setJob((prev) => {
            if (!prev || prev.jobId !== jobId) return prev;
            const nextLogs = [...prev.logs, `[${nowStamp()}] ${stage.log}`];
            const done = stage.pct >= 100;
            return {
              ...prev,
              progress: stage.pct,
              phase: stage.phase,
              logs: nextLogs,
              status: done ? 'completed' : 'running',
              outputUrl: done ? previewUrl : prev.outputUrl,
              outputSizeBytes: done ? previewBlob.size : prev.outputSizeBytes,
              completedAt: done ? new Date().toISOString() : undefined,
            };
          });
        }, stage.ms);
        simTimersRef.current.push(timerId);
      });
    },
    [clearSimulation, edl, previewCmd.command, previewCmd.filterComplex, settings]
  );

  async function handleStartExport() {
    clearSimulation();
    setSubmitting(true);
    setError(null);
    setJob(null);

    // Run Simulated Fallback directly in memory without calling any backend API route
    if (settings.mode === 'browser-simulated') {
      runLocalSimulation();
      setSubmitting(false);
      return;
    }

    try {
      const dims = resolveOutputDimensions(settings.resolution, settings.aspectRatio);

      // Rasterize every RTL/LTR motion layer on browser canvas so HarfBuzz/Pango ligatures
      // and custom uploaded fonts render with zero shaping bugs inside the FFmpeg MP4.
      const motionOverlays = settings.burnInMotion
        ? edl.motionLayers.map((layer) => ({
            layerId: layer.id,
            startSec: layer.startSec,
            durationSec: layer.durationSec,
            pngDataUrl: renderMotionOverlayPng(layer, dims.width, dims.height),
          }))
        : [];

      const shotSources = edl.shots.map((shot) => {
        const clip = assets.rawVideos.find((v) => v.id === shot.clipId);
        return {
          shotId: shot.id,
          url: clip?.thumbnailUrl || clip?.url || '',
          label: clip?.name || `${shot.clipId}.mp4`,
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
        // Static hosting (e.g. Vercel) returned HTML/plain text or no backend worker — fall back gracefully
        runLocalSimulation(
          `Server FFmpeg worker unavailable on this host (status ${result.status || 'offline'}). Switched to local browser simulation.`
        );
        return;
      }

      if (!result.ok || !result.data) {
        throw new Error(result.error || 'Export request failed.');
      }

      setJob(result.data);
    } catch (err) {
      // Network error or unreachable server — fall back gracefully without raw JSON parse errors
      const message = err instanceof Error ? err.message : 'Server worker unreachable.';
      runLocalSimulation(`Could not reach FFmpeg worker (${message}). Running local browser simulation.`);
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

  const outDims = resolveOutputDimensions(settings.resolution, settings.aspectRatio);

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
                Simulated Fallback
              </button>
            </div>
            <p className="text-[11px] text-[#7C8698]">
              {settings.mode === 'ffmpeg-server'
                ? 'Spawns the Node.js FFmpeg worker to encode a downloadable H.264/AAC .mp4.'
                : 'Runs a safe browser-only progress & log simulation without invoking FFmpeg.'}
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

          <button
            type="button"
            disabled={submitting || job?.status === 'running'}
            onClick={handleStartExport}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-[#111317] bg-[#E5A43B] hover:bg-[#EEB454] rounded-md transition-colors cursor-pointer disabled:opacity-50"
          >
            <Film className="w-4 h-4" />
            {submitting || job?.status === 'running'
              ? 'Rendering...'
              : settings.mode === 'ffmpeg-server'
                ? 'Render Downloadable MP4'
                : 'Run Simulated Export'}
          </button>

          {error && (
            <p className="text-xs text-[#F2B8B5]">{error}</p>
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
                  {job ? job.phase : 'Ready to compile EDL into an H.264/AAC MP4 master.'}
                </p>
              </div>
              {job && (
                <span className="text-xs font-mono text-[#E5A43B] tabular-nums">
                  {job.progress}% · {job.status}
                </span>
              )}
            </div>

            <div className="h-2 bg-[#0D0F13] rounded-full overflow-hidden">
              <div
                className="h-full bg-[#E5A43B] transition-[width] duration-300"
                style={{ width: `${job?.progress ?? 0}%` }}
              />
            </div>

            {job?.outputUrl && job.status === 'completed' && (
              <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 bg-[#1B221D] border border-[#2D4434] rounded-md">
                <div className="text-xs text-[#D5E6DA] tabular-nums">
                  {job.mode === 'browser-simulated'
                    ? 'Standalone export preview ready'
                    : 'Master encoded successfully'}
                  {job.outputSizeBytes ? ` · ${formatBytes(job.outputSizeBytes)}` : ''}
                </div>
                <a
                  href={job.outputUrl}
                  download={
                    job.mode === 'browser-simulated'
                      ? `${assets.projectName}_export_preview.html`
                      : `kadr_${settings.resolution}_${settings.aspectRatio.replace(':', 'x')}.mp4`
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-[#111317] bg-[#E5A43B] hover:bg-[#EEB454] rounded transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  {job.mode === 'browser-simulated' ? 'Download HTML Preview' : 'Download MP4'}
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
